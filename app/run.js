"use strict";
// Show mode: a full-screen reference for running the show, one scene at a time.
// Reads the saved PLOT INPUT (worked out the same way as the SHOW sheet). Nothing here touches any file or the board.

const RUN_BLOCKS = [["shownotes", "Show notes"], ["cue", "GO cue"], ["updown", "Mics up / down"], ["strip", "Channel strip"], ["onnow", "On now"], ["offstage", "On stage, mic off"],
  ["switches", "Mic switches"], ["lines", "Lines & solos"], ["notes", "Notes"], ["next", "Coming up"]];
const RUN = {a: null, i: 0, typed: "", typedAt: 0};
function runPrefs() {
  return Object.assign({blocks: RUN_BLOCKS.map(b => b[0]), size: 1, theme: "dark", rail: true, ahead: 2, short: false, view: "scene"}, S.prefs.run || {});
}
function runKey() { return "run-pos:" + S.show; }

async function showMode(path, g) {
  S.show = path;
  const view = runPrefs().view;
  if (view === "sheet") return runSheetPage(path, g);                // Show mode, run sheet view
  if (REF_VIEWS.some(v => v[0] === view)) return refPage(path, g, view);   // Show mode, one of the reference sheets
  if (view === "script" && typeof followScriptPage === "function") return followScriptPage(path, g);   // script follow
  if (document.body.classList.contains("refmode")) leaveRefMode();
  if (document.body.classList.contains("sheetmode")) leaveSheetMode();
  document.body.classList.add("runmode");
  $("#side").hidden = true;
  $("#main").innerHTML = `<div class="empty"><span class="spin"></span></div>`;
  const r = await api("/api/dash?" + q({show: path}));
  if (g !== S.gen) return;
  const a = r.analysis || {};
  if (!a.ok) {
    $("#main").innerHTML = `<div class="page"><div class="card"><h3>Can't open show mode</h3><p>${esc(a.error || "no plot")}</p>
      <a class="btn" href="${showLink(path)}">Back</a></div></div>`;
    return;
  }
  RUN.a = a;
  RUN.name = (S.shows.find(s => s.path === path) || {}).name || path.split("/").pop();
  let pos = 0;
  try { pos = +(localStorage.getItem(runKey()) || 0); } catch (e) { /* private window */ }
  RUN.i = Math.min(Math.max(0, pos), a.scenes.length - 1);
  runPrepare();
  drawRun();
}
// the Scene | Run sheet switch at the top of Show mode (both views share where you are)
function showViewSwitch(cur) {
  const extra = typeof followViews === "function" ? followViews() : [];       // 📜 Script, only when script follow is on (for this show)
  return [["scene", "◉ Scene"], ["sheet", "▤ Run sheet"], ...extra, ...REF_VIEWS].map(([k, l]) => `<button class="${cur === k ? "on" : ""}" data-view="${k}">${l}</button>`).join("");
}
function bindViewSwitch() {
  $$("[data-view]").forEach(b => b.onclick = async () => {
    if (b.classList.contains("on")) return;
    await savePrefs({run: Object.assign(runPrefs(), {view: b.dataset.view})});
    showMode(S.show, S.gen);
  });
}
function leaveShowMode() {
  liveDetach();
  document.body.classList.remove("runmode");
  document.documentElement.removeAttribute("data-run");
  $("#side").hidden = false;
}

// what changes in each scene (same rules as the SHOW sheet's run sheets)
function runPrepare() { RUN.info = sceneChanges(RUN.a); }
function sceneChanges(a) {          // also used by the print view
  fillRoles(a);
  const onSt = ON_AT_GO;
  let prev = new Set();
  return a.scenes.map(s => {
    const on = new Set(), off = [], sw = [];
    s.cells.forEach(([st, who, role, frm], i) => {
      if (onSt.has(st)) on.add(i);
      else if (st === "OFF") off.push(i);
      else if (st === "SWITCH") sw.push({i, frm: frm || "?", to: who || "?"});
      if (st === "OFF-ON" || st === "OFF-ON-OFF") off.push(i);
    });
    const up = [...on].filter(i => !prev.has(i)).sort((x, y) => x - y), down = [...prev].filter(i => !on.has(i)).sort((x, y) => x - y);
    const lines = [], notes = [];
    for (const [k, items] of Object.entries(s.mic || {})) for (const [kind, text] of items) {
      if (kind === "when" || kind === "page") continue;
      const pg = items.filter(([kk]) => kk === "page").map(([, t]) => t.replace(/^p/i, "").trim()).join(", ");
      if (kind === "line") lines.push({i: +k, sym: "★", text, page: pg});
      else if (kind === "solo") lines.push({i: +k, sym: "♪", text, page: pg});
      else if (kind === "later") notes.push({i: +k, sym: "†", text, cls: "early"});
      else notes.push({i: +k, sym: kind === "question" ? "?" : "", text});
    }
    s.cells.forEach(([st], i) => {
      if (MID_SYM[st]) {
        const when = ((s.mic || {})[i] || []).filter(([k]) => k === "when").map(([, t]) => t).join("; ");
        const pg = ((s.mic || {})[i] || []).filter(([k]) => k === "page").map(([, t]) => t.replace(/^p/i, "").trim()).join(", ");
        lines.push({i, sym: MID_SYM[st], text: when || MID_SAYS[st], mid: true, page: pg});
      }
    });
    const order = l => { const m = l.text.match(/^(\d+)(st|nd|rd|th)\b/i); return m ? +m[1] : 99; };
    lines.sort((p, q) => order(p) - order(q));          // lines in the order they're said (1st:, 2nd: …)
    for (const t of s.notes) notes.push({i: null, sym: t.includes("?") ? "?" : "", text: t});
    if (s.shared) notes.unshift({i: null, sym: "◆", text: "Shared-lead / ensemble number"});
    prev = on;
    return {on: [...on].sort((x, y) => x - y), up, down, off, sw, lines: groupLines(lines, on, a.board.length), notes};
  });
}
const chLabel = i => {
  const b = RUN.a.board[i], m = RUN.a.mic_numbers[b];
  return `Ch${b}${m ? `<small> mic ${m}</small>` : ""}`;
};
const whoOf = (s, i) => nameOf(s, i);
function cueHTML(t) {
  const m = t.match(/^([A-Z]+)\s*([\d.]*)\s*:?\s*(.*)$/);
  const types = RUN.a.settings.cue_types.map(c => c[0]);
  const type = m && types.includes(m[1]) ? m[1] : "";
  const col = type ? "#" + RUN.a.settings.cue_types.find(c => c[0] === type)[2] : "";
  const qlab = RUN.a.settings.qlab.includes(type);
  const clean = t.replace(/^Cue( start| is)?\s*:?\s*/, "");
  const cp = cuePage(type ? m[3] : clean);
  return `<div class="rcue ${qlab ? "qlab" : ""}">${type ? `<span class="rtype" style="background:${col}">${esc(type)}${m[2] ? " " + esc(m[2]) : ""}</span>` : ""}<span>${esc(cp.text)}${pageTag(cp.page)}${qlab ? cueGoHTML(cp.go) : ""}</span></div>`;
}
function chips(s, list, cls, sym = () => "") {
  return list.length ? list.map(i => `<span class="rchip ${cls}"><b>${chLabel(i)}</b> ${sym(i)}${esc(whoOf(s, i))}</span>`).join("") : `<span class="rnone">—</span>`;
}

function drawRun() {
  const p = runPrefs(), a = RUN.a, i = RUN.i, s = a.scenes[i], x = RUN.info[i];
  const on = k => p.blocks.includes(k);
  document.documentElement.dataset.run = p.theme;
  try { localStorage.setItem(runKey(), String(i)); } catch (e) { /* ignore */ }
  const block = (k, title, body, cls = "") => on(k) ? `<section class="rblock ${cls}" data-sz="${k}"><h4>${title}</h4>${body}</section>` : "";
  const st = idx => s.cells[idx][0];
  const sym = idx => st(idx) === "LEAD" ? "▲ " : st(idx) === "LINE" ? "★ " : MID_SYM[st(idx)] ? MID_SYM[st(idx)] + " " : "";
  const here = notesAt(runNotes(), s.n);
  const n = a.scenes.length;
  const ahead = [];
  for (let k = 1; k <= p.ahead && i + k < n; k++) ahead.push(k);
  const allOff = x.on.length === 0 && x.down.length > 0;
  // short form (like the run sheets' "ALL ON except …"): when it's the shorter list
  const offAfter = a.board.map((b, k) => k).filter(k => !x.on.includes(k));
  const strip = (kind, key) => () => chanStrip(a, s, x, kind, k => whoOf(s, k), key);      // names, strip or both (▦ Strips)
  const upAll = p.short && (!offAfter.length || offAfter.length < x.up.length), downAll = allOff || (p.short && x.down.length && x.on.length < x.down.length);
  const upWords = !x.up.length ? chips(s, [], "up") :
    p.short && !offAfter.length ? `<div class="rall" style="color:#3fbf63">ALL MICS ON</div>` :
    p.short && offAfter.length < x.up.length ? `<div class="rall" style="color:#3fbf63">ALL ON except</div>${chips(s, offAfter, "off")}` : chips(s, x.up, "up", sym);
  const upHTML = x.up.length ? stripOr("up", upWords, upAll, strip("up", "up")) : upWords;
  const downWords = allOff ? `<div class="rall">ALL MICS OFF</div>` :
    p.short && x.down.length && x.on.length < x.down.length ? `<div class="rall">ALL OFF except</div>${chips(s, x.on, "on", sym)}` : chips(s, x.down, "down");
  const downHTML = x.down.length ? stripOr("down", downWords, downAll, strip("down", "down")) : downWords;

  $("#main").innerHTML = `<div class="run" style="--rs:${p.size}">
    <header class="rtop"><button class="rbtn" id="r-exit" title="Back to the dashboard">✕</button>
      <span class="seg rview">${showViewSwitch("scene")}</span>
      <span class="rshow">${esc(RUN.name)}</span><span class="rpos">${i + 1} / ${n}</span><span class="grow"></span>
      <span class="rjump" id="r-jump"></span>
      <button class="rbtn ${p.short ? "on" : ""}" id="r-short" title="Mics up / down: “ALL ON except …” when that's the shorter list">ALL … except</button>
      ${liveButtons()}
      <button class="rbtn" id="r-edit" title="Change this scene's cues or add a note (saved right away, like Quick changes)">✎ Cue / note</button>
      <button class="rbtn" id="r-set" title="Customize">⚙</button><button class="rbtn" id="r-full" title="Full screen (F)">⛶</button></header>
    <div class="rbody ${p.rail ? "" : "norail"}">
      ${p.rail ? `<nav class="rrail" id="r-rail" data-sz="rail">${a.scenes.map((sc, k) => {
        const bar = k && sc.act !== a.scenes[k - 1].act;
        return `${bar || !k ? `<div class="ract">Act ${esc(sc.act)}</div>` : ""}<a data-k="${k}" class="${k === i ? "on" : ""}">${sc.page ? `<span class="rpg">p${esc(sc.page)}</span>` : ""}<b>${sc.n}</b> ${esc(sc.shown)}</a>`;
      }).join("")}</nav>` : ""}
      <main class="rmain">
        <div class="rhead" data-sz="head"><div class="rql">${s.n}</div><div class="rtitle"><div>${esc(s.shown)}</div>
          <span class="rmeta">Act ${esc(s.act)}${s.page ? ` · page ${esc(s.page)}` : ""} · board: <span class="boardtitle">${esc(s.board_title)}</span></span></div></div>
        ${typeof followBar === "function" ? followBar() : ""}
        ${on("shownotes") && here.length ? `<section class="rblock rnotes" data-sz="shownotes"><h4>⚠ Show notes</h4>${here.map(n =>
          `<div class="rnote">${noteBadge(n.kind)}${n.ch ? `<b>Ch${esc(n.ch)}</b> ` : ""}${esc(n.note)} ${n.to && n.to !== n.from ? `<small>(QL ${esc(n.from)}–${esc(n.to)})</small>` : ""}</div>`).join("")}</section>` : ""}
        ${block("cue", "GO cue", (s.cue.length || s.extra.length) ? (mg => mg.cues.map((t, j) => j ? cueHTML(t) : cueHTML(t).replace(/<\/div>$/, mergeTagHTML(mg.tag) + "</div>")).join(""))(mergeCues(s.cue, s.extra, RUN.a.settings.qlab, so().mergeCues)) : `<span class="rnone">no cue written</span>`, "rcueblock")}
        ${on("updown") ? `<div class="rrow2">
          <section class="rblock rup" data-sz="up"><h4>Mics up <span>${x.up.length}</span></h4>${upHTML}</section>
          <section class="rblock rdown" data-sz="down"><h4>Mics down <span>${x.down.length}</span></h4>${downHTML}</section></div>` : ""}
        ${on("strip") ? `<section class="rblock" data-sz="strip"><h4>All channels</h4><div class="rstrip">${s.cells.map(([stt, who, role, frm], k) =>
          `<div class="rcell st-${stt}" title="${esc(stt)}"><span class="rc">${a.board[k]}</span><span class="rn">${esc(stt === "SWITCH" ? `${frm || "?"}→${who || "?"}` : stt === "OUT" ? "" : who || "")}</span>
          <span class="rs">${stt === "OUT" ? "" : stt}</span></div>`).join("")}</div></section>` : ""}
        <div class="rrow3">
          ${block("onnow", `On now <span>${x.on.length}</span>`, chips(s, x.on, "on", sym))}
          ${block("offstage", `On stage, mic off <span>${x.off.length}</span>`, chips(s, x.off, "off"))}
          ${block("switches", `Mic switches <span>${x.sw.length}</span>`, x.sw.length ? stripOr("switches", x.sw.map(w => `<span class="rchip sw"><b>${chLabel(w.i)}</b> ${esc(w.frm)} → ${esc(w.to)}</span>`).join(""), false, strip("switches", "switches")) : `<span class="rnone">—</span>`)}
        </div>
        <div class="rrow2">
          ${block("lines", "Lines & solos", x.lines.length ? stripOr("leads", leadOpts().fmt === "full" && leadOpts().mid ? x.lines.map(l => l.group ? `<div class="rline"><b>${l.sym} ${esc(l.text)}:</b> ${esc(groupText(l, k => `Ch${a.board[k]} ${nameOf(s, k)}`))}${pageTag(l.page)}</div>` :
            `<div class="rline"><b>${l.sym} ${chLabel(l.i)} ${esc(whoOf(s, l.i))}</b> ${esc(l.text)}${pageTag(l.page)}</div>`).join("") :
            leadItems(a, s, x, k => `Ch${a.board[k]} ${nameOf(s, k)}`, true, false).map(it => `<div class="rline">${esc(it.text)}${pageTag(it.page)}</div>`).join(""),
            false, strip("leads", "leads")) : `<span class="rnone">—</span>`)}
          ${block("notes", "Notes", x.notes.length ? x.notes.map(t => `<div class="rline ${t.cls || ""}">${t.sym ? `<b>${t.sym}</b> ` : ""}${t.i !== null ? `<b>${chLabel(t.i)} ${esc(whoOf(s, t.i))}:</b> ` : ""}${esc(t.text)}</div>`).join("") : `<span class="rnone">—</span>`)}
        </div>
        ${on("next") ? `<section class="rblock rnext" data-sz="next"><h4>Coming up</h4>${ahead.length ? ahead.map(k => {
          const ns = a.scenes[i + k], nx = RUN.info[i + k];
          const nn = notesAt(runNotes(), ns.n).filter(n => +n.from === ns.n);
          return `<div class="rnx" data-k="${i + k}"><div class="rnxh"><b>${ns.n}</b> ${esc(ns.shown)}</div>
            ${nn.map(n => `<div class="rnxn">⚠ ${n.ch ? "Ch" + esc(n.ch) + " " : ""}${esc(n.note)}</div>`).join("")}
            <div class="rnxc">${[...ns.cue, ...ns.extra].slice(0, 3).map(t => esc(t)).join(" · ") || "<span class='rnone'>no cue</span>"}</div>
            <div class="rnxm">${nextUpDown(ns, nx)}
              ${nx.sw.length ? `<span class="p">⇄ ${nx.sw.map(w => `Ch${a.board[w.i]} ${esc(w.frm)}→${esc(w.to)}`).join(", ")}</span>` : ""}</div></div>`;
        }).join("") : `<span class="rnone">End of the show</span>`}</section>` : ""}
      </main></div>
    <footer class="rfoot"><button class="rbtn big" id="r-prev" ${i ? "" : "disabled"}>◀ ${i ? a.scenes[i - 1].n : ""}</button>
      <span class="rhint">← → or space to move · type a QL number and Enter to jump · F full screen</span>
      <button class="rbtn big" id="r-next" ${i < n - 1 ? "" : "disabled"}>${i < n - 1 ? a.scenes[i + 1].n : ""} ▶</button></footer></div>`;
  $("#r-exit").onclick = () => { leaveShowMode(); go(showLink(S.show)); };
  applyRunSizes();
  bindViewSwitch();
  $("#r-prev").onclick = () => runGo(RUN.i - 1);
  $("#r-next").onclick = () => runGo(RUN.i + 1);
  $("#r-full").onclick = toggleFull;
  $("#r-set").onclick = () => runSettings(drawRun);
  $("#r-edit").onclick = () => editSceneDialog(s.n);
  showColorVars($(".run"));
  $("#r-short").onclick = () => { savePrefs({run: Object.assign(runPrefs(), {short: !p.short})}); drawRun(); };
  bindLiveButtons(drawRun);
  liveAttach(RUN.a.scenes, () => RUN.i, (to, remote) => runGo(to, remote));   // MIDI / OSC in, if 📡 Follow is on
  if (typeof followAttach === "function") followAttach(RUN.a.scenes, () => RUN.i, (to, send) => runGo(to, send ? false : "nosend"));
  $$("[data-k]").forEach(el => el.onclick = () => runGo(+el.dataset.k));
  const cur = $("#r-rail a.on");
  if (cur) {
    $$(`#r-rail a[data-k="${i + 1}"]`).forEach(a => a.classList.add("nx"));
    $$(`#r-rail a[data-k="${i - 1}"]`).forEach(a => a.classList.add("pv"));
    scrollCurrent($("#r-rail"), cur);
  }
}
// short form for the preview, like the run sheets: "ALL ON except Ch9" when that's shorter
function nextUpDown(ns, nx) {
  const a = RUN.a, nm = z => `Ch${a.board[z]} ${esc(whoOf(ns, z))}`;
  const off = a.board.map((b, z) => z).filter(z => !nx.on.includes(z));
  const upAll = nx.up.length > 4 && off.length < nx.up.length, downAll = nx.down.length && (!nx.on.length || (nx.down.length > 4 && nx.on.length < nx.down.length));
  const want = (key, all) => ["always", "both"].includes(stripMode(key)) || (stripMode(key) === "all" && all);
  if ((nx.up.length && want("up", upAll)) || (nx.down.length && want("down", downAll))) {     // the strips (▦ Strips)
    const st = (kind, key) => chanStrip(a, ns, nx, kind, z => whoOf(ns, z), key);
    return (nx.up.length ? `<span class="g">▲ ${st("up", "up")}</span>` : "") + (nx.down.length ? `<span class="r">▼ ${st("down", "down")}</span>` : "");
  }
  let up = "", down = "";
  if (nx.up.length) up = nx.up.length > 4 && off.length < nx.up.length ?
    (off.length ? `▲ ALL ON except ${off.map(nm).join(", ")}` : "▲ ALL ON") : `▲ ${nx.up.map(nm).join(", ")}`;
  if (nx.down.length) down = !nx.on.length ? "▼ ALL OFF" : nx.down.length > 4 && nx.on.length < nx.down.length ?
    `▼ ALL OFF except ${nx.on.map(nm).join(", ")}` : `▼ ${nx.down.map(nm).join(", ")}`;
  return (up ? `<span class="g">${up}</span>` : "") + (down ? `<span class="r">${down}</span>` : "");
}
// show notes in the same shape as the Show notes tab (from / to / ch / kind / note)
function runNotes() {
  return (RUN.a.show_notes || []).map(n => ({from: n.frm, to: n.to, ch: n.ch, kind: n.kind, note: n.note}));
}
// each box has its own size (A− / A+ on hover), on top of the overall text size
const RUN_SIZE_NAMES = {head: "QL number and title", rail: "Scene list", shownotes: "Show notes", cue: "GO cue", up: "Mics up", down: "Mics down",
  strip: "All channels", onnow: "On now", offstage: "On stage, mic off", switches: "Mic switches", lines: "Lines & solos", notes: "Notes", next: "Coming up"};
function applyRunSizes() {
  const sizes = runPrefs().sizes || {};
  $$("[data-sz]").forEach(el => {
    const k = el.dataset.sz, z = sizes[k] || 1;
    el.style.fontSize = z === 1 ? "" : z + "em";
    if (!$(".rsz", el)) {
      const c = document.createElement("span");
      c.className = "rsz";
      c.innerHTML = `<button data-zd="-1" title="Smaller">A−</button><button data-zd="1" title="Bigger">A+</button>`;
      el.append(c);
      $$("button", c).forEach(b => b.onclick = e => {
        e.stopPropagation();
        const p = runPrefs(), s = Object.assign({}, p.sizes || {});
        s[k] = Math.round(Math.max(0.5, Math.min(3, (s[k] || 1) + 0.1 * +b.dataset.zd)) * 10) / 10;
        savePrefs({run: Object.assign(p, {sizes: s})});
        applyRunSizes();
      });
    }
    $(".rsz", el).title = `${RUN_SIZE_NAMES[k] || k}: ${Math.round(z * 100)}%`;
  });
}
function runGo(k, remote) {
  if (!RUN.a) return;
  const from = RUN.i;
  RUN.i = Math.min(Math.max(0, k), RUN.a.scenes.length - 1);
  drawRun();
  liveMoved(RUN.a.scenes, from, RUN.i, remote);       // MIDI / OSC out, if 📤 Send is on
}
function toggleFull() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
}
function runSettings(redraw) {
  const p = so();
  modal({title: "Customize show mode", html: `
    <label><b>Show these</b></label><div class="arr" style="margin:6px 0 14px">${RUN_BLOCKS.map(([k, l]) =>
      `<label class="it"><input type="checkbox" data-b="${k}" ${p.blocks.includes(k) ? "checked" : ""}> ${l}</label>`).join("")}</div>
    <div class="row"><b>Text size</b>${[[0.85, "S"], [1, "M"], [1.2, "L"], [1.45, "XL"]].map(([v, l]) =>
      `<label class="row" style="gap:3px"><input type="radio" name="rsz" value="${v}" ${p.size === v ? "checked" : ""}>${l}</label>`).join("")}</div>
    <label><b>Size of each part</b> <span class="muted small">(also: hover over a box and use its A− / A+)</span></label>
    <table class="et" style="margin:6px 0 12px">${Object.entries(RUN_SIZE_NAMES).map(([k, l]) => `<tr><td>${l}</td>
      <td style="width:150px"><input type="range" min="0.5" max="3" step="0.1" value="${(p.sizes || {})[k] || 1}" data-rsz="${k}" style="width:140px"></td>
      <td class="mono small" data-rszv="${k}">${Math.round(((p.sizes || {})[k] || 1) * 100)}%</td></tr>`).join("")}</table>
    <div class="row" style="margin-top:10px"><b>Colors</b>${[["dark", "Dark (backstage)"], ["light", "Light"]].map(([v, l]) =>
      `<label class="row" style="gap:3px"><input type="radio" name="rth" value="${v}" ${p.theme === v ? "checked" : ""}>${l}</label>`).join("")}</div>
    <div class="row" style="margin-top:10px"><label class="row" style="gap:4px"><input type="checkbox" id="rrail" ${p.rail ? "checked" : ""}> Scene list on the left</label>
      <label class="row" style="gap:4px">Look ahead <select class="inp" id="rahead">${[1, 2, 3, 4].map(v => `<option ${p.ahead === v ? "selected" : ""}>${v}</option>`).join("")}</select> scenes</label></div>
    <div class="row" style="margin-top:10px"><b>Scrolling</b><select class="inp" id="rscroll">${SCROLL_MODES.map(([v, l]) => `<option value="${v}" ${p.scroll === v ? "selected" : ""}>${l}</option>`).join("")}</select>
      <span class="muted small">where the current scene sits in the scene list and the run sheet</span></div>
    <div class="row" style="margin-top:10px"><b>Highlight</b>
      <label class="row" style="gap:3px">current <input type="color" id="rc-cur" value="${p.curColor}"></label>
      <label class="row" style="gap:3px">next <input type="color" id="rc-nxt" value="${p.nextColor}"></label>
      <label class="row" style="gap:3px">previous <input type="color" id="rc-prv" value="${p.prevColor}"></label>
      <label class="row" style="gap:3px">QLab cues <input type="color" id="rc-ql" value="${p.qlabColor}"></label></div>
    <div class="row" style="margin-top:10px"><b>Names</b><select class="inp" id="rnames">${NAME_MODES.map(([v, l]) => `<option value="${v}" ${p.names === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    ${leadFormHTML()}
    <div class="row" style="margin-top:10px"><b>Strips</b><button class="btn small" id="rstrips">▦ Each column: names or a channel strip, sizes, line order…</button></div>
    <div class="row" style="margin-top:10px"><b>Mics changing together</b><select class="inp" id="rgroups">${[["both", "the list (and ALL OFF except … in brackets)"], ["list", "just the list"], ["except", "just ALL OFF except …"]].map(([v, l]) =>
      `<option value="${v}" ${p.midGroups === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <div class="row" style="margin-top:10px"><b>What a QLab cue is taken on</b><select class="inp" id="rcuego">${[["inline", "after the cue, smaller"], ["below", "on its own line under the cue"], ["off", "hidden"]].map(([v, l]) =>
      `<option value="${v}" ${p.cueGo === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <label class="row" style="gap:6px;margin-top:10px" title="The PLOT INPUT keeps every cue; this is only how they're shown"><input type="checkbox" id="rmergeq" ${p.mergeCues ? "checked" : ""}> Sound / projection cues as a tag on the GO cue (“+ SQ”, “+ SQ×2”), not listed on their own</label>
    <label class="row" style="gap:6px;margin-top:10px"><input type="checkbox" id="rshowall" ${p.showAll ? "checked" : ""}> Run sheet: show long cells in full (off: cut long ones, with “more”)</label>`,
    onOpen: m => {
      $$("[data-rsz]", m).forEach(x => x.oninput = () => { $(`[data-rszv="${x.dataset.rsz}"]`, m).textContent = Math.round(x.value * 100) + "%"; });
      $("#rstrips", m).onclick = () => stripDialog(redraw || drawRun);
    },
    buttons: [{label: "Reset sizes", onClick: async () => { await savePrefs({run: Object.assign(runPrefs(), {sizes: {}})}); (redraw || drawRun)(); }},
      {label: "Cancel"}, {label: "Save", primary: true, onClick: async m => {
      const sizes = Object.fromEntries($$("[data-rsz]", m).map(x => [x.dataset.rsz, +x.value]).filter(([, v]) => v !== 1));
      const np = {blocks: RUN_BLOCKS.map(b => b[0]).filter(k => $(`[data-b="${k}"]`, m).checked), sizes,
        size: +$("input[name=rsz]:checked", m).value, theme: $("input[name=rth]:checked", m).value,
        rail: $("#rrail", m).checked, ahead: +$("#rahead", m).value, scroll: $("#rscroll", m).value,
        curColor: $("#rc-cur", m).value, nextColor: $("#rc-nxt", m).value, prevColor: $("#rc-prv", m).value, qlabColor: $("#rc-ql", m).value,
        names: $("#rnames", m).value, ...leadFormRead(m), midGroups: $("#rgroups", m).value, cueGo: $("#rcuego", m).value, showAll: $("#rshowall", m).checked, mergeCues: $("#rmergeq", m).checked};
      await savePrefs({run: Object.assign(runPrefs(), np)});     // keep the other Show mode settings
      (redraw || drawRun)();
    }}]});
}
document.addEventListener("keydown", e => {
  if (!document.body.classList.contains("runmode") || $(".modal") || e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (["ArrowRight", "ArrowDown", " ", "PageDown"].includes(k)) { e.preventDefault(); RUN.typed = ""; return runGo(RUN.i + 1); }
  if (["ArrowLeft", "ArrowUp", "PageUp"].includes(k)) { e.preventDefault(); RUN.typed = ""; return runGo(RUN.i - 1); }
  if (k === "Home") return runGo(0);
  if (k === "End") return runGo(RUN.a.scenes.length - 1);
  if (k === "f" || k === "F") return toggleFull();
  if (k === "Escape" && !document.fullscreenElement) { RUN.typed = ""; const j = $("#r-jump"); if (j) j.textContent = ""; return; }
  if (/^\d$/.test(k)) {
    if (Date.now() - RUN.typedAt > 2500) RUN.typed = "";
    RUN.typed += k; RUN.typedAt = Date.now();
    $("#r-jump").textContent = "go to QL " + RUN.typed + " ↵";
    return;
  }
  if (k === "Backspace" && RUN.typed) { RUN.typed = RUN.typed.slice(0, -1); $("#r-jump").textContent = RUN.typed ? "go to QL " + RUN.typed + " ↵" : ""; return; }
  if (k === "Enter" && RUN.typed) {
    const idx = RUN.a.scenes.findIndex(s => s.n === +RUN.typed);
    RUN.typed = "";
    if (idx >= 0) runGo(idx); else { $("#r-jump").textContent = "no such scene"; }
  }
});

// ✎ in Show mode: change this scene's cues / notes, or add a show note. Saved right away (with a backup and
// an Undo in Quick changes), the same way Quick changes does it, at any time - not only before a show.
async function editSceneDialog(n) {
  const r = await api("/api/quick?" + showQ());
  const row = (r.rows || []).find(x => x.n === n);
  if (!row) return toast("Can't find that scene in the plot", "bad");
  const fields = [["cue", "GO cue"], ["sq", "Sound cues (SQ) - SQ12: Thunder (1.4) | what it's taken on"], ["pq", "Projection cues (PQ)"], ["notes", "Notes"]];
  modal({title: `QL ${n} · ${row.title}`, html: fields.map(([k, l]) =>
      `<label class="pvl">${esc(l)}</label><textarea class="inp full" rows="2" data-ek="${k}">${esc(row[k] || "")}</textarea>`).join("") +
    `<p class="muted small">Saved straight into the plot and the sheets are made again (the old plot goes to backups; Undo is in Quick changes).
     Cues and notes don't change the board.</p><button class="btn" id="ed-note">+ Show note for this scene…</button>`,
    onOpen: m => { $("#ed-note", m).onclick = () => noteDialog({from: String(n), to: String(n)}, -1, () => showMode(S.show, S.gen)); },
    buttons: [{label: "Cancel"}, {label: "Save", primary: true, onClick: async m => {
      const o = buildOpts();
      const changed = $$("[data-ek]", m).filter(t => t.value.trim() !== String(row[t.dataset.ek] || "").trim());
      for (const t of changed) {
        const x = await post("quick_edit", {show: S.show, out: o.out || "", base: o.base || "", op: "text", n, kind: t.dataset.ek, value: t.value});
        if (!x.ok) { showOutput("Not saved", x); return false; }
      }
      if (changed.length) { toast("Saved", "ok"); document.body.classList.contains("sheetmode") ? runSheetPage(S.show, S.gen) : showMode(S.show, S.gen); }
    }}]});
}
