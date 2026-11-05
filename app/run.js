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
  return [["scene", "◉ Scene"], ["sheet", "▤ Run sheet"], ...REF_VIEWS].map(([k, l]) => `<button class="${cur === k ? "on" : ""}" data-view="${k}">${l}</button>`).join("");
}
function bindViewSwitch() {
  $$("[data-view]").forEach(b => b.onclick = async () => {
    if (b.classList.contains("on")) return;
    await savePrefs({run: Object.assign(runPrefs(), {view: b.dataset.view})});
    showMode(S.show, S.gen);
  });
}
function leaveShowMode() {
  document.body.classList.remove("runmode");
  document.documentElement.removeAttribute("data-run");
  $("#side").hidden = false;
}

// what changes in each scene (same rules as the SHOW sheet's run sheets)
function runPrepare() { RUN.info = sceneChanges(RUN.a); }
function sceneChanges(a) {          // also used by the print view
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
      if (kind === "when") continue;
      if (kind === "line") lines.push({i: +k, sym: "★", text});
      else if (kind === "solo") lines.push({i: +k, sym: "♪", text});
      else if (kind === "later") notes.push({i: +k, sym: "†", text, cls: "early"});
      else notes.push({i: +k, sym: kind === "question" ? "?" : "", text});
    }
    s.cells.forEach(([st], i) => {
      if (MID_SYM[st]) {
        const when = ((s.mic || {})[i] || []).filter(([k]) => k === "when").map(([, t]) => t).join("; ");
        lines.push({i, sym: MID_SYM[st], text: when || MID_SAYS[st], mid: true});
      }
    });
    const order = l => { const m = l.text.match(/^(\d+)(st|nd|rd|th)\b/i); return m ? +m[1] : 99; };
    lines.sort((p, q) => order(p) - order(q));          // lines in the order they're said (1st:, 2nd: …)
    for (const t of s.notes) notes.push({i: null, sym: t.includes("?") ? "?" : "", text: t});
    if (s.shared) notes.unshift({i: null, sym: "◆", text: "Shared-lead / ensemble number"});
    prev = on;
    return {on: [...on].sort((x, y) => x - y), up, down, off, sw, lines, notes};
  });
}
const chLabel = i => {
  const b = RUN.a.board[i], m = RUN.a.mic_numbers[b];
  return `Ch${b}${m ? `<small> mic ${m}</small>` : ""}`;
};
const whoOf = (s, i) => s.cells[i][1] || "?";
function cueHTML(t) {
  const m = t.match(/^([A-Z]+)\s*([\d.]*)\s*:?\s*(.*)$/);
  const types = RUN.a.settings.cue_types.map(c => c[0]);
  const type = m && types.includes(m[1]) ? m[1] : "";
  const col = type ? "#" + RUN.a.settings.cue_types.find(c => c[0] === type)[2] : "";
  const qlab = RUN.a.settings.qlab.includes(type);
  const clean = t.replace(/^Cue( start| is)?\s*:?\s*/, "");
  return `<div class="rcue ${qlab ? "qlab" : ""}">${type ? `<span class="rtype" style="background:${col}">${esc(type)}${m[2] ? " " + esc(m[2]) : ""}</span><span>${esc(m[3])}</span>` : `<span>${esc(clean)}</span>`}</div>`;
}
function chips(s, list, cls, sym = () => "") {
  return list.length ? list.map(i => `<span class="rchip ${cls}"><b>${chLabel(i)}</b> ${sym(i)}${esc(whoOf(s, i))}</span>`).join("") : `<span class="rnone">—</span>`;
}

function drawRun() {
  const p = runPrefs(), a = RUN.a, i = RUN.i, s = a.scenes[i], x = RUN.info[i];
  const on = k => p.blocks.includes(k);
  document.documentElement.dataset.run = p.theme;
  try { localStorage.setItem(runKey(), String(i)); } catch (e) { /* ignore */ }
  const block = (k, title, body, cls = "") => on(k) ? `<section class="rblock ${cls}"><h4>${title}</h4>${body}</section>` : "";
  const st = idx => s.cells[idx][0];
  const sym = idx => st(idx) === "LEAD" ? "▲ " : st(idx) === "LINE" ? "★ " : MID_SYM[st(idx)] ? MID_SYM[st(idx)] + " " : "";
  const here = notesAt(runNotes(), s.n);
  const n = a.scenes.length;
  const ahead = [];
  for (let k = 1; k <= p.ahead && i + k < n; k++) ahead.push(k);
  const allOff = x.on.length === 0 && x.down.length > 0;
  // short form (like the run sheets' "ALL ON except …"): when it's the shorter list
  const offAfter = a.board.map((b, k) => k).filter(k => !x.on.includes(k));
  const upHTML = !x.up.length ? chips(s, [], "up") : p.short && !offAfter.length ? `<div class="rall" style="color:#3fbf63">ALL MICS ON</div>` :
    p.short && offAfter.length < x.up.length ? `<div class="rall" style="color:#3fbf63">ALL ON except</div>${chips(s, offAfter, "off")}` : chips(s, x.up, "up", sym);
  const downHTML = p.short && x.down.length && x.on.length < x.down.length ? `<div class="rall">ALL OFF except</div>${chips(s, x.on, "on", sym)}` : chips(s, x.down, "down");

  $("#main").innerHTML = `<div class="run" style="--rs:${p.size}">
    <header class="rtop"><button class="rbtn" id="r-exit" title="Back to the dashboard">✕</button>
      <span class="seg rview">${showViewSwitch("scene")}</span>
      <span class="rshow">${esc(RUN.name)}</span><span class="rpos">${i + 1} / ${n}</span><span class="grow"></span>
      <span class="rjump" id="r-jump"></span>
      <button class="rbtn ${p.short ? "on" : ""}" id="r-short" title="Mics up / down: “ALL ON except …” when that's the shorter list">ALL … except</button>
      <button class="rbtn" id="r-set" title="Customize">⚙</button><button class="rbtn" id="r-full" title="Full screen (F)">⛶</button></header>
    <div class="rbody ${p.rail ? "" : "norail"}">
      ${p.rail ? `<nav class="rrail" id="r-rail">${a.scenes.map((sc, k) => {
        const bar = k && sc.act !== a.scenes[k - 1].act;
        return `${bar || !k ? `<div class="ract">Act ${esc(sc.act)}</div>` : ""}<a data-k="${k}" class="${k === i ? "on" : ""}"><b>${sc.n}</b> ${esc(sc.shown)}</a>`;
      }).join("")}</nav>` : ""}
      <main class="rmain">
        <div class="rhead"><div class="rql">${s.n}</div><div class="rtitle"><div>${esc(s.shown)}</div>
          <span class="rmeta">Act ${esc(s.act)}${s.page ? ` · page ${esc(s.page)}` : ""} · board: <span class="boardtitle">${esc(s.board_title)}</span></span></div></div>
        ${on("shownotes") && here.length ? `<section class="rblock rnotes"><h4>⚠ Show notes</h4>${here.map(n =>
          `<div class="rnote">${noteBadge(n.kind)}${n.ch ? `<b>Ch${esc(n.ch)}</b> ` : ""}${esc(n.note)} ${n.to && n.to !== n.from ? `<small>(QL ${esc(n.from)}–${esc(n.to)})</small>` : ""}</div>`).join("")}</section>` : ""}
        ${block("cue", "GO cue", (s.cue.length || s.extra.length) ? [...s.cue, ...s.extra].map(cueHTML).join("") : `<span class="rnone">no cue written</span>`, "rcueblock")}
        ${on("updown") ? `<div class="rrow2">
          <section class="rblock rup"><h4>Mics up <span>${x.up.length}</span></h4>${upHTML}</section>
          <section class="rblock rdown"><h4>Mics down <span>${x.down.length}</span></h4>${allOff ? `<div class="rall">ALL MICS OFF</div>` : downHTML}</section></div>` : ""}
        ${on("strip") ? `<section class="rblock"><h4>All channels</h4><div class="rstrip">${s.cells.map(([stt, who, role, frm], k) =>
          `<div class="rcell st-${stt}" title="${esc(stt)}"><span class="rc">${a.board[k]}</span><span class="rn">${esc(stt === "SWITCH" ? `${frm || "?"}→${who || "?"}` : stt === "OUT" ? "" : who || "")}</span>
          <span class="rs">${stt === "OUT" ? "" : stt}</span></div>`).join("")}</div></section>` : ""}
        <div class="rrow3">
          ${block("onnow", `On now <span>${x.on.length}</span>`, chips(s, x.on, "on", sym))}
          ${block("offstage", `On stage, mic off <span>${x.off.length}</span>`, chips(s, x.off, "off"))}
          ${block("switches", `Mic switches <span>${x.sw.length}</span>`, x.sw.length ? x.sw.map(w => `<span class="rchip sw"><b>${chLabel(w.i)}</b> ${esc(w.frm)} → ${esc(w.to)}</span>`).join("") : `<span class="rnone">—</span>`)}
        </div>
        <div class="rrow2">
          ${block("lines", "Lines & solos", x.lines.length ? x.lines.map(l => `<div class="rline"><b>${l.sym} ${chLabel(l.i)} ${esc(whoOf(s, l.i))}</b> ${esc(l.text)}</div>`).join("") : `<span class="rnone">—</span>`)}
          ${block("notes", "Notes", x.notes.length ? x.notes.map(t => `<div class="rline ${t.cls || ""}">${t.sym ? `<b>${t.sym}</b> ` : ""}${t.i !== null ? `<b>${chLabel(t.i)} ${esc(whoOf(s, t.i))}:</b> ` : ""}${esc(t.text)}</div>`).join("") : `<span class="rnone">—</span>`)}
        </div>
        ${on("next") ? `<section class="rblock rnext"><h4>Coming up</h4>${ahead.length ? ahead.map(k => {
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
  bindViewSwitch();
  $("#r-prev").onclick = () => runGo(RUN.i - 1);
  $("#r-next").onclick = () => runGo(RUN.i + 1);
  $("#r-full").onclick = toggleFull;
  $("#r-set").onclick = runSettings;
  $("#r-short").onclick = () => { savePrefs({run: Object.assign(runPrefs(), {short: !p.short})}); drawRun(); };
  $$("[data-k]").forEach(el => el.onclick = () => runGo(+el.dataset.k));
  const cur = $("#r-rail a.on");
  if (cur) cur.scrollIntoView({block: "center"});
}
// short form for the preview, like the run sheets: "ALL ON except Ch9" when that's shorter
function nextUpDown(ns, nx) {
  const a = RUN.a, nm = z => `Ch${a.board[z]} ${esc(whoOf(ns, z))}`;
  const off = a.board.map((b, z) => z).filter(z => !nx.on.includes(z));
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
function runGo(k) {
  if (!RUN.a) return;
  RUN.i = Math.min(Math.max(0, k), RUN.a.scenes.length - 1);
  drawRun();
}
function toggleFull() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
}
function runSettings() {
  const p = runPrefs();
  modal({title: "Customize show mode", html: `
    <label><b>Show these</b></label><div class="arr" style="margin:6px 0 14px">${RUN_BLOCKS.map(([k, l]) =>
      `<label class="it"><input type="checkbox" data-b="${k}" ${p.blocks.includes(k) ? "checked" : ""}> ${l}</label>`).join("")}</div>
    <div class="row"><b>Text size</b>${[[0.85, "S"], [1, "M"], [1.2, "L"], [1.45, "XL"]].map(([v, l]) =>
      `<label class="row" style="gap:3px"><input type="radio" name="rsz" value="${v}" ${p.size === v ? "checked" : ""}>${l}</label>`).join("")}</div>
    <div class="row" style="margin-top:10px"><b>Colors</b>${[["dark", "Dark (backstage)"], ["light", "Light"]].map(([v, l]) =>
      `<label class="row" style="gap:3px"><input type="radio" name="rth" value="${v}" ${p.theme === v ? "checked" : ""}>${l}</label>`).join("")}</div>
    <div class="row" style="margin-top:10px"><label class="row" style="gap:4px"><input type="checkbox" id="rrail" ${p.rail ? "checked" : ""}> Scene list on the left</label>
      <label class="row" style="gap:4px">Look ahead <select class="inp" id="rahead">${[1, 2, 3, 4].map(v => `<option ${p.ahead === v ? "selected" : ""}>${v}</option>`).join("")}</select> scenes</label></div>`,
    buttons: [{label: "Cancel"}, {label: "Save", primary: true, onClick: async m => {
      const np = {blocks: RUN_BLOCKS.map(b => b[0]).filter(k => $(`[data-b="${k}"]`, m).checked),
        size: +$("input[name=rsz]:checked", m).value, theme: $("input[name=rth]:checked", m).value,
        rail: $("#rrail", m).checked, ahead: +$("#rahead", m).value};
      await savePrefs({run: np});
      drawRun();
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
