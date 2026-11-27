"use strict";
// Script follow: the settings page (#/follow), the 📜 Script view in Show mode, and the follow bar in the Scene
// view and the run sheet. This file is only loaded when script follow is switched on (gui.py leaves it out
// otherwise), and Show mode only calls into it through `typeof followX === "function"` checks.
// The listening and tracking happen in the app (follow/); this page shows them and, only if you choose,
// moves Show mode (which sends MIDI / OSC only if 📤 Send is on as well).

// on for this show? (the overall switch is on, or this file wouldn't be loaded)
const followOn = (show = S.show) => FOLLOW_SHOWS.includes(show);
function followViews() { return followOn() ? [["script", "📜 Script"]] : []; }
const FL = {es: null, st: null, script: null, show: null, scenes: null, getIndex: null, go: null, cfg: null,
  due: null, dueTimer: null, self: false, taken: null, redraw: null};
const F_STYLES = [["document", "Document"], ["rolling", "Rolling lines"], ["karaoke", "Karaoke"]];
const F_MODES = {watch: ["Watch", "only shows where the actors are"],
  verify: ["Verify", "says when each GO is due and whether you're late; does nothing by itself"],
  advance: ["Auto-advance", "moves Show mode at the GO (sends nothing)"],
  advance_send: ["Auto-advance + send", "moves Show mode and sends what MIDI & OSC says (only if 📤 Send is on too)"]};
const F_COMBINE = {single: ["One recognizer", "the simplest; use this to start"],
  fast_confirm: ["Fast + accurate", "a streaming one moves the place right away, a slower accurate one confirms or corrects it"],
  speech_singing: ["Speech + singing", "one for spoken lines, another for sung lines (the script says which are sung)"],
  vote: ["Vote", "2–3 on the same audio; their evidence adds up, and how many agree shows as confidence"],
  compare: ["Compare", "one leads, the others are shown next to it (to pick the best in rehearsal)"]};
const F_SLOT_NAMES = {main: "Recognizer", fast: "Fast (streaming)", confirm: "Accurate (confirms)", speech: "Spoken lines",
  singing: "Sung lines", vote: "Voters", others: "Shown next to it"};
const fp = () => Object.assign({fstyle: "rolling", fbefore: 2, fafter: 4, fsize: 1}, S.prefs.run || {});
const confColor = (c, status) => status === "lost" ? "#d64545" : status === "holding" ? "#e0a100" : c >= 0.75 ? "#2f9e4f" : c >= 0.45 ? "#e0a100" : "#d64545";
const confWord = st => !st || !st.running ? "not following" : st.status === "following" ? `${Math.round(st.conf * 100)}% sure` :
  st.status === "holding" ? "holding" : st.status === "lost" ? "lost: searching" : st.status;

// ---------- the link to the app (only while following, unless "always" is chosen; the settings page always)
function followConnect(force) {
  if (FL.es) return;
  if (!force && FOLLOW_LINK !== "always" && !FL.st?.running) return;
  FL.es = new EventSource(`/api/follow/stream?t=${encodeURIComponent(TOKEN)}`);
  FL.es.onmessage = e => {
    let m; try { m = JSON.parse(e.data); } catch (x) { return; }
    if (m.type === "follow") { FL.st = m.state; followUpdate(); }
    else if (m.type === "follow_due") followDue(m);
    else if (m.type === "follow_taken") followTakenShow(m);
  };
}
function followDetach() {
  if (FL.es) { FL.es.close(); FL.es = null; }
  FL.getIndex = FL.go = FL.scenes = FL.redraw = null;
  clearInterval(FL.dueTimer); FL.dueTimer = null;
}
async function followLoad(show) {
  if (FL.show === show && FL.script) return;
  FL.show = show;
  const [sc, st, c] = await Promise.all([api("/api/follow/script?" + q({show})), api("/api/follow/state"), api("/api/follow/config")]);
  FL.script = sc.missing || sc.ok === false ? null : sc;
  FL.st = st; FL.cfg = c.config;
}
// Show mode (Scene view / run sheet) tells us how to read and move it
function followAttach(scenes, getIndex, go) {
  if (!followOn()) return;
  FL.scenes = scenes; FL.getIndex = getIndex; FL.go = go;
  followLoad(S.show).then(() => {
    if (FOLLOW_LINK !== "always" && !FL.st?.running && FL.es) { FL.es.close(); FL.es = null; }   // e.g. left open by the settings page
    followConnect(); followBindBar(); followUpdate();
  });
}
// Show mode moved: if that was the operator (not us), how did it compare with the script?
function followMoved(scenes, from, to, remote) {
  if (FL.self || remote || !FL.st?.running || to !== from + 1 || !scenes[to]) return;
  FL.due = null;
  post("follow_go", {kind: "GO", num: scenes[to].n});
}

// ---------- the bar in the Scene view and the run sheet
function followBar() {
  if (!followOn()) return "";
  return `<div class="fbar" id="f-bar"><span class="fdot" id="f-dot"></span><span class="fconf" id="f-conf"></span>
    <span class="fline" id="f-line"></span><span class="fnext" id="f-next"></span><span class="fdue" id="f-due"></span>
    <span class="grow"></span><span class="fmode" id="f-mode"></span>
    <button class="rbtn" id="f-run" title="Start or stop following the script"></button></div>`;
}
function followBindBar() {
  const b = $("#f-run");
  if (b) b.onclick = followToggle;
}
async function followToggle() {
  if (FL.st?.running) {
    await post("follow_stop", {}); FL.st = {running: false}; followUpdate();
    if (FOLLOW_LINK !== "always" && FL.es) { FL.es.close(); FL.es = null; }
    return;
  }
  const r = await post("follow_start", {show: S.show});
  if (!r.ok) return showOutput("Can't follow yet", r);
  FL.st = r.state; FL.script = null; FL.show = null;
  await followLoad(S.show);
  followConnect();
  followUpdate();
}
function lineOf(li) {
  const l = FL.script?.lines[li];
  return l ? (l.who ? `<b>${esc(l.who)}:</b> ` : "") + esc(l.text) : "";
}
function followUpdate() {
  const st = FL.st || {};
  const dot = $("#f-dot");
  if (dot) {
    dot.style.background = st.running ? confColor(st.conf, st.status) : "#777";
    $("#f-conf").textContent = confWord(st) + (st.running && st.voters > 1 ? ` · ${st.agree}/${st.voters} agree` : "");
    $("#f-conf").title = st.why || "";
    $("#f-line").innerHTML = st.running && st.line >= 0 ? lineOf(st.line) : st.running ? "<i>waiting for the first line…</i>" : "";
    $("#f-next").innerHTML = st.running && st.next ? `${esc(st.next.kind)} ${esc(st.next.num)} in <b>${st.next.words_left}</b> words` : "";
    $("#f-mode").textContent = (F_MODES[st.mode || FL.cfg?.mode] || [""])[0];
    $("#f-run").textContent = st.running ? "■ Stop following" : "▶ Follow script";
    $("#f-run").classList.toggle("on", !!st.running);
    if (st.problems?.length || st.audio_error) $("#f-conf").title = [...(st.problems || []), st.audio_error].filter(Boolean).join("\n");
  }
  if (FL.redraw) FL.redraw();
}
// a cue's place in the script has been reached
function followDue(m) {
  const mode = FL.st?.mode || FL.cfg?.mode || "verify";
  if (m.kind !== "GO") {
    flashDue(`${m.kind} ${m.num}${m.label ? " · " + m.label : ""}`, m.skipped);
    return;
  }
  if (!FL.scenes || !FL.getIndex) return;
  const i = FL.getIndex(), k = FL.scenes.findIndex(s => String(s.n) === String(m.num));
  if (k < 0 || k <= i) return;                      // already there (or past it)
  if (mode === "watch") return;
  FL.due = {num: m.num, k, at: Date.now(), skipped: m.skipped};
  clearInterval(FL.dueTimer);
  FL.dueTimer = setInterval(drawDue, 200);
  drawDue();
  if ((mode === "advance" || mode === "advance_send") && !m.skipped && m.conf >= (FL.cfg?.verify?.advance_min_conf ?? 0.75) && k === i + 1) {
    setTimeout(() => {
      if (!FL.due || FL.due.num !== m.num || FL.getIndex() !== i) return;    // the operator already moved
      FL.self = true;
      try { FL.go(k, mode === "advance_send"); } finally { FL.self = false; }
      FL.due = null; drawDue();
      toast(`Auto-advanced to ${m.num}`, "ok", 2000);
    }, 1000 * (FL.cfg?.verify?.advance_delay || 0));
  }
}
function drawDue() {
  const el = $("#f-due");
  if (!el) return;
  if (!FL.due || (FL.getIndex && FL.getIndex() >= FL.due.k)) { el.innerHTML = ""; el.className = "fdue"; FL.due = null; clearInterval(FL.dueTimer); return; }
  const s = (Date.now() - FL.due.at) / 1000, late = s > (FL.cfg?.verify?.late_after ?? 1.5);
  el.className = "fdue on" + (late ? " late" : "");
  el.innerHTML = FL.due.skipped ? `GO ${esc(FL.due.num)}: <b>skipped past it?</b>` :
    `GO ${esc(FL.due.num)} ${late ? `<b>late ${s.toFixed(1)} s</b>` : "<b>now</b>"}`;
}
function flashDue(text, skipped) {
  const el = $("#f-due");
  if (!el || FL.due) return;
  el.className = "fdue on cue"; el.textContent = (skipped ? "skipped past " : "") + text;
  setTimeout(() => { if (!FL.due) { el.className = "fdue"; el.textContent = ""; } }, 4000);
}
function followTakenShow(m) {
  if (m.verdict === "late") toast(`${m.cue}: ${m.late} s late`, "bad", 3000);
  else if (m.verdict === "on time") toast(`${m.cue}: on time (${m.late} s)`, "ok", 1800);
  else if (m.verdict === "early") toast(`${m.cue}: ${m.early_words} words early`, "bad", 3000);
}

// ---------- 📜 Script view in Show mode
async function followScriptPage(path, g) {
  S.show = path;
  if (!followOn(path)) { await savePrefs({run: Object.assign(runPrefs(), {view: "scene"})}); return showMode(path, g); }
  if (document.body.classList.contains("sheetmode")) leaveSheetMode();
  document.body.classList.add("refmode");
  $("#side").hidden = true;
  $("#main").innerHTML = `<div class="empty"><span class="spin"></span></div>`;
  const r = await api("/api/dash?" + q({show: path}));
  if (g !== S.gen) return;
  FL.show = null; await followLoad(path);
  if (g !== S.gen) return;
  const scenes = r.analysis?.scenes || [];
  let i = 0;
  try { i = Math.min(+(localStorage.getItem("run-pos:" + path) || 0), scenes.length - 1); } catch (e) { /* private window */ }
  const p = fp();
  document.documentElement.dataset.run = runPrefs().theme;
  $("#main").innerHTML = `<div class="rsheet fscript"><header class="rtop rstop">
      <button class="rbtn" id="fs-x" title="Back to the dashboard">✕</button>
      <span class="seg rview">${showViewSwitch("script")}</span>
      <span class="seg">${F_STYLES.map(([k, l]) => `<button class="${p.fstyle === k ? "on" : ""}" data-fst="${k}">${l}</button>`).join("")}</span>
      <span class="seg" title="Text size"><button data-fz="-1">A−</button><button data-fz="1">A+</button></span>
      <span class="grow"></span>
      <span class="fql" id="fs-ql"></span>
      <button class="rbtn" id="fs-sim" title="Type what's said (testing, or when the audio's out)">⌨ Type</button>
      <button class="rbtn" id="fs-eng" title="What each recognizer hears">Recognizers</button>
      <a class="rbtn" href="#/follow" title="Script follow settings">⚙</a></header>
    ${followBar()}
    <div class="fsbody" id="fs-body" style="--fz:${p.fsize}"></div>
    <div class="fseng" id="fs-engs" hidden></div>
    <footer class="rsfoot">Click a word: “we're here”, or put a cue there · ← → move Show mode like the Scene view · the place is shared with the Scene view and the run sheet</footer></div>`;
  bindViewSwitch();
  $("#fs-x").onclick = () => { leaveRefMode(); followDetach(); go(showLink(S.show)); };
  $$("[data-fst]").forEach(b => b.onclick = async () => { await savePrefs({run: Object.assign(runPrefs(), {fstyle: b.dataset.fst})}); followScriptPage(path, S.gen); });
  $$("[data-fz]").forEach(b => b.onclick = async () => {
    const z = Math.round(Math.max(0.6, Math.min(3, fp().fsize + 0.15 * +b.dataset.fz)) * 100) / 100;
    await savePrefs({run: Object.assign(runPrefs(), {fsize: z})}); $("#fs-body").style.setProperty("--fz", z);
  });
  $("#fs-sim").onclick = followTypeDialog;
  $("#fs-eng").onclick = () => { const e = $("#fs-engs"); e.hidden = !e.hidden; drawEngines(); };
  const setI = k => {
    i = Math.max(0, Math.min(k, scenes.length - 1));
    try { localStorage.setItem("run-pos:" + path, String(i)); } catch (e) { /* ignore */ }
    $("#fs-ql").innerHTML = scenes[i] ? `<b>${scenes[i].n}</b> ${esc(scenes[i].shown)}` : "";
  };
  setI(i);
  FL.scenes = scenes; FL.getIndex = () => i;
  FL.go = (k, send) => { const from = i; setI(k); liveMoved(scenes, from, i, send ? false : "nosend"); drawDue(); };
  if (FL.st?.running) followConnect();
  followBindBar();
  FL.redraw = drawScript;
  FL.lastWord = null;
  drawScript(true);
  followUpdate();
  const onKey = e => {
    if (!document.querySelector(".fscript")) return document.removeEventListener("keydown", onKey);
    if ($(".modal") || e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (["ArrowRight", " ", "PageDown"].includes(e.key)) { e.preventDefault(); const from = i; setI(i + 1); liveMoved(scenes, from, i, false); drawDue(); }
    if (["ArrowLeft", "PageUp"].includes(e.key)) { e.preventDefault(); const from = i; setI(i - 1); liveMoved(scenes, from, i, false); }
  };
  document.addEventListener("keydown", onKey);
}
function drawScript(full) {
  const body = $("#fs-body");
  if (!body) { FL.redraw = null; return; }
  const sc = FL.script, st = FL.st || {}, p = fp();
  if (!sc) {
    body.innerHTML = `<div class="card" style="margin:20px">This show has no script yet. Add one in <a href="#/follow">Script follow › Script</a>.</div>`;
    return;
  }
  const w = st.running ? st.word : -1, prov = st.provisional;
  const cur = w >= 0 ? sc.words[w][1] : -1;
  const anchorsAt = {};
  for (const a of sc.anchors) (anchorsAt[a.word] = anchorsAt[a.word] || []).push(a);
  const lineHTML = (li, cls = "") => {
    const l = sc.lines[li];
    if (l.kind === "page") return `<div class="fpg">page ${esc(l.page)}</div>`;
    if (l.kind === "head") return `<div class="fhd">${esc(l.text)}</div>`;
    if (l.kind === "dir" || l.kind === "mark") return `<div class="fdir">${esc(l.text)}</div>`;
    let out = "", at = 0;
    for (let k = l.w0; k < l.w1; k++) {
      const [, , a, b] = sc.words[k];
      if (a < at) { out += anchorsAt[k] ? anchorChips(anchorsAt[k]) : ""; continue; }      // "1969" -> several words
      out += esc(l.text.slice(at, a));
      const said = w >= 0 && k <= w, maybe = prov != null && k > w && k <= prov;
      out += `<span class="fw ${said ? "said" : ""} ${maybe ? "maybe" : ""} ${k === w ? "now" : ""}" data-w="${k}">${esc(l.text.slice(a, b))}</span>`;
      at = b;
      if (anchorsAt[k]) out += anchorChips(anchorsAt[k]);
    }
    out += esc(l.text.slice(at));
    return `<div class="fl ${l.kind === "sung" ? "sung" : ""} ${li === cur ? "cur" : ""} ${cls}" data-li="${li}">${l.who ? `<span class="fwho">${esc(l.who)}</span>` : ""}<span class="ft">${out}</span></div>`;
  };
  if (p.fstyle === "document") {
    if (full || !body.querySelector(".fdoc")) body.innerHTML = `<div class="fdoc">${sc.lines.map((l, li) => lineHTML(li)).join("")}</div>`;
    else {                                              // only redraw the lines that changed (a long script)
      const touched = new Set([cur, FL.lastLine, ...(prov != null ? [sc.words[prov][1]] : []), ...(FL.lastProvLine != null ? [FL.lastProvLine] : [])]);
      for (const li of touched) if (li != null && li >= 0) { const el = body.querySelector(`[data-li="${li}"]`); if (el) el.outerHTML = lineHTML(li); }
    }
    const el = body.querySelector(".fl.cur");
    if (el && cur !== FL.lastLine) scrollCurrent(body, el);
  } else if (p.fstyle === "rolling") {
    const said = sc.lines.map((l, li) => li).filter(li => ["line", "sung"].includes(sc.lines[li].kind));
    const pos = Math.max(0, said.indexOf(cur));
    const before = said.slice(Math.max(0, pos - p.fbefore), pos), after = said.slice(pos + 1, pos + 1 + p.fafter);
    body.innerHTML = `<div class="froll">${before.map(li => lineHTML(li, "past")).join("")}${said.length ? lineHTML(said[pos], "big") : ""}${after.map(li => lineHTML(li, "ahead")).join("")}</div>`;
  } else {
    const said = sc.lines.map((l, li) => li).filter(li => ["line", "sung"].includes(sc.lines[li].kind));
    const pos = Math.max(0, said.indexOf(cur));
    body.innerHTML = `<div class="fkara">${pos > 0 ? lineHTML(said[pos - 1], "past") : ""}${lineHTML(said[pos], "big")}${said[pos + 1] != null ? lineHTML(said[pos + 1], "ahead") : ""}</div>`;
  }
  FL.lastLine = cur; FL.lastProvLine = prov != null ? sc.words[prov][1] : null;
  $$("[data-w]", body).forEach(el => el.onclick = e => wordMenu(+el.dataset.w, e));
  if (!$("#fs-engs").hidden) drawEngines();
}
function anchorChips(list) {
  return list.map(a => `<span class="fanc ${a.kind === "GO" ? "go" : ""}" title="${esc(a.how || "")}${a.label ? ": " + esc(a.label) : ""}">▶ ${esc(a.kind)} ${esc(a.num)}</span>`).join("");
}
function wordMenu(k, e) {
  const sc = FL.script, word = sc.words[k], l = sc.lines[word[1]];
  const cues = [];
  for (const s of FL.scenes || []) {
    cues.push(["GO", String(s.n), `GO ${s.n} · ${s.shown}`]);
    for (const t of [...s.cue, ...s.extra]) { const m = t.match(/^([A-Z]{1,3}Q)\s*([\d.]+)/); if (m) cues.push([m[1], m[2], `${m[1]} ${m[2]} · ${t.slice(0, 60)}`]); }
  }
  const placed = new Set(sc.anchors.map(a => a.kind + " " + a.num));
  modal({title: `“${l.text.slice(word[2], word[3])}”`, html: `<p class="muted">${esc(l.who ? l.who + ": " : "")}${esc(l.text)}</p>
    <label class="pvl">Put a cue right after this word</label>
    <select class="inp full" id="wm-cue">${cues.map(([kd, n, lab]) => `<option value="${kd} ${n}">${placed.has(kd + " " + n) ? "✓ " : ""}${esc(lab)}</option>`).join("")}</select>
    <p class="muted small">✓ = already has a place (this moves it). Saved for this show in script/anchors.json.</p>`,
    buttons: [{label: "Cancel"}, {label: "We're here now", onClick: async () => {
      if (!FL.st?.running) { toast("Start following first", "bad"); return false; }
      await post("follow_set", {word: k});
    }}, {label: "Put the cue here", primary: true, onClick: async m => {
      const [kind, num] = $("#wm-cue", m).value.split(" ");
      if (!FL.st?.running) { toast("Start following first (the cue places are kept by the follower)", "bad"); return false; }
      const r = await post("follow_anchor", {kind, num, word: k});
      if (!r.ok) { showOutput("Not saved", r); return false; }
      FL.script.anchors = r.anchors; drawScript(true); toast(`${kind} ${num} goes here now`, "ok");
    }}]});
}
function drawEngines() {
  const el = $("#fs-engs"), st = FL.st || {};
  if (!el || el.hidden) return;
  const sc = FL.script;
  el.innerHTML = (st.engines || []).map(e => `<div class="feng ${e.state}"><span class="fdot" style="background:${e.state === "running" ? (e.agree === false ? "#e0a100" : "#2f9e4f") : e.state === "missing" ? "#777" : "#d64545"}"></span>
    <b>${esc(e.id)}</b> <small>${esc(e.kind)} · ${esc(e.state)}${e.latency != null ? ` · ${e.latency} s` : ""}${e.word != null && sc ? ` · at “${esc(sc.words[e.word][0])}” ${e.agree ? "✓" : "✗"}` : ""}</small>
    <div class="flast">${esc(e.last || e.why || "")}</div></div>`).join("") || `<span class="muted">Not following.</span>`;
}
function followTypeDialog() {
  modal({title: "Type what's said", wide: true, html: `<p class="muted">Sent as the “typed” recognizer: overrides the others for 5 s. For trying it out,
    rehearsing without audio, or nudging it when the audio's bad. Paste several lines and Replay sends them one by one.</p>
    <textarea class="inp full" rows="5" id="ty-text" placeholder="the last train to westbrook left an hour ago"></textarea>
    <div class="row" style="margin-top:8px"><label class="row" style="gap:4px">Replay speed <input class="inp" id="ty-wps" type="number" value="2.5" step="0.5" style="width:70px"> words / s</label></div>`,
    buttons: [{label: "Close"}, {label: "Replay lines", onClick: async m => {
      if (!FL.st?.running) { toast("Start following first", "bad"); return false; }
      const lines = $("#ty-text", m).value.split("\n").map(s => s.trim()).filter(Boolean), wps = +$("#ty-wps", m).value || 2.5;
      m.remove();
      for (const l of lines) {
        const ws = l.split(/\s+/);
        for (let k = 1; k <= ws.length; k++) { await post("follow_say", {text: ws.slice(0, k).join(" "), final: k === ws.length}); await new Promise(r => setTimeout(r, 1000 / wps)); }
      }
    }}, {label: "Send", primary: true, onClick: async m => {
      if (!FL.st?.running) { toast("Start following first", "bad"); return false; }
      await post("follow_say", {text: $("#ty-text", m).value, final: true});
      $("#ty-text", m).value = ""; return false;
    }}]});
}

// ---------- settings (#/follow)
async function followPage(g) {
  $("#main").innerHTML = `<div class="page"><div class="empty"><span class="spin"></span></div></div>`;
  const r = await api("/api/follow/config");
  if (g !== S.gen) return;
  if (r.ok === false) { $("#main").innerHTML = `<div class="page"><div class="card bad">${esc(r.out)}</div></div>`; return; }
  FL.cfgPage = {c: r.config, kinds: r.kinds, avail: r.available, slots: r.slots, show: FL.cfgPage?.show || (S.shows.find(s => !s.example) || S.shows[0] || {}).path};
  drawFollowPage();
  followConnect(true);
  FL.redraw = () => { const e = $("#fo-status"); if (e) e.innerHTML = statusLine(); };
}
function statusLine() {
  const st = FL.st || {};
  return st.running ? `<span class="fdot" style="background:${confColor(st.conf, st.status)}"></span> following · ${confWord(st)} · input level ${st.level ?? "–"}
    ${st.audio_error ? `<span class="bad"> · audio: ${esc(st.audio_error)}</span>` : ""}${(st.problems || []).map(p => `<div class="bad small">${esc(p)}</div>`).join("")}
    ${st.local?.running ? `<div class="small">Local model server: ${st.local.ready ? "ready" : "<span class='spin'></span> loading models…"}${st.local.ollama ? " · Ollama running" : ""}</div>` : ""}
    ${(st.engines || []).filter(e => e.state !== "running").map(e => `<div class="small muted">${esc(e.id)}: ${esc(e.state)} ${esc(e.why || "")}</div>`).join("")}` :
    `<span class="fdot" style="background:#777"></span> not following`;
}
function drawFollowPage() {
  const P = FL.cfgPage, c = P.c, eng = c.engines;
  const engOpt = (sel, filter = () => true) => eng.filter(filter).map(e => `<option value="${e.id}" ${sel === e.id ? "selected" : ""}>${esc(e.name || e.id)}${P.avail[e.id]?.ok ? "" : " (not ready)"}</option>`).join("");
  const slotHTML = (P.slots[c.combine] || []).map(slot => {
    const v = c.slots[slot];
    if (Array.isArray(v) || slot === "vote" || slot === "others") {
      const list = Array.isArray(v) ? v : [];
      return `<div class="row"><b style="width:150px">${F_SLOT_NAMES[slot]}</b>${eng.filter(e => !["typed", "align", "band"].includes(e.kind)).map(e =>
        `<label class="row" style="gap:3px"><input type="checkbox" data-slotm="${slot}" value="${e.id}" ${list.includes(e.id) ? "checked" : ""}>${esc(e.name || e.id)}</label>`).join("")}</div>`;
    }
    return `<div class="row"><b style="width:150px">${F_SLOT_NAMES[slot]}</b><select class="inp" data-slot="${slot}">${engOpt(v, e => !["align", "band"].includes(e.kind))}</select></div>`;
  }).join("");
  const showOpts = S.shows.map(s => `<option value="${esc(s.path)}" ${P.show === s.path ? "selected" : ""}>${esc(s.name)}</option>`).join("");
  $("#main").innerHTML = `<div class="page fset" style="max-width:1050px">
    <div class="row"><h1 style="font-size:22px;margin:10px 0">Script follow</h1><span class="grow"></span>
      <label class="row fmaster"><input type="checkbox" id="fo-master" checked> <b>On</b> <span class="muted small">(off: none of it runs or loads, Show mode is untouched)</span></label></div>

    <div class="card"><h3>Follow a show</h3>
      <div class="row"><select class="inp" id="fo-show">${showOpts}</select>
        <label class="row fmaster" style="gap:4px"><input type="checkbox" id="fo-showon" ${followOn(P.show) ? "checked" : ""}> on for this show</label>
        <button class="btn primary" id="fo-start">▶ Start following</button><button class="btn" id="fo-stop">■ Stop</button>
        <a class="btn" id="fo-view">📜 Open the script view</a></div>
      <div id="fo-status" style="margin-top:8px">${statusLine()}</div>
      <div id="fo-script" class="muted small" style="margin-top:8px"></div>
      <div class="row" style="margin-top:8px"><span class="btn" id="fo-up">⬆ Add / replace the script (.txt or .docx)</span>
        <a class="btn" href="#/help/Script%20follow">Script format</a></div></div>

    <div class="card"><h3>What it does</h3>${Object.entries(F_MODES).map(([k, [l, d]]) =>
      `<label class="row frad"><input type="radio" name="fo-mode" value="${k}" ${c.mode === k ? "checked" : ""}><b>${l}</b><span class="muted">${d}</span></label>`).join("")}
      <div class="row" style="margin-top:8px"><label class="row" style="gap:4px">Late after <input class="inp" type="number" step="0.5" id="fo-late" value="${c.verify.late_after}" style="width:64px"> s</label>
        <label class="row" style="gap:4px">Auto-advance only when at least <input class="inp" type="number" step="0.05" min="0" max="1" id="fo-minc" value="${c.verify.advance_min_conf}" style="width:64px"> sure</label>
        <label class="row" style="gap:4px">and after <input class="inp" type="number" step="0.1" id="fo-delay" value="${c.verify.advance_delay}" style="width:64px"> s</label></div>
      <p class="muted small">You can always move Show mode yourself (keys, a USB button that types a key, or a MIDI footswitch through MIDI & OSC); that's the GO it checks for lateness.</p></div>

    <div class="card"><h3>Recognizers</h3>
      <div class="row"><b style="width:150px">Combine</b><select class="inp" id="fo-comb">${Object.entries(F_COMBINE).map(([k, [l]]) => `<option value="${k}" ${c.combine === k ? "selected" : ""}>${l}</option>`).join("")}</select>
        <span class="muted small">${esc(F_COMBINE[c.combine][1])}</span></div>
      ${slotHTML}
      <table class="et fengs" style="margin-top:10px"><tr><th></th><th>Name</th><th>Kind</th><th>Model / server</th><th>Hints</th><th>If it fails, use</th><th></th></tr>
      ${eng.map((e, k) => `<tr><td>${P.avail[e.id]?.ok ? "✓" : `<span title="${esc(P.avail[e.id]?.why || "")}">✗</span>`}</td>
        <td><input class="inp" data-e="${k}" data-f="name" value="${esc(e.name || "")}" style="width:170px"><div class="muted small">${esc(e.id)}</div></td>
        <td><span title="${esc(P.kinds[e.kind]?.about || "")}">${esc(P.kinds[e.kind]?.name || e.kind)}</span>${P.avail[e.id]?.ok ? "" : `<div class="muted small">${esc(P.avail[e.id]?.why || "")}</div>`}</td>
        <td>${["whisper", "parakeet", "vosk", "remote", "align"].includes(e.kind) ? `<input class="inp" data-e="${k}" data-f="model" value="${esc(e.model || "")}" placeholder="model" style="width:230px">` : ""}
          ${["remote", "align"].includes(e.kind) ? `<input class="inp" data-e="${k}" data-f="url" value="${esc(e.url || "")}" placeholder="http://workstation:8000/v1" style="width:230px">` : ""}</td>
        <td>${P.kinds[e.kind]?.hints ? `<input type="checkbox" data-e="${k}" data-f="hints" ${e.hints !== false ? "checked" : ""} title="give it the next lines of the script">` : ""}</td>
        <td>${e.kind === "typed" || e.kind === "band" ? "" : `<select class="inp" data-e="${k}" data-f="fallback"><option value="">nothing</option>${engOpt(e.fallback, x => x.id !== e.id && !["typed", "align", "band"].includes(x.kind))}</select>`}</td>
        <td>${e.kind === "typed" ? "" : `<button class="btn small" data-copy="${k}" title="another one of this kind (e.g. a second model)">+</button>`}${DEFAULT_IDS.includes(e.id) ? "" : `<button class="btn small" data-del="${k}">✕</button>`}</td></tr>`).join("")}</table>
      <p class="muted small">Hover a kind for what it's good at. Hints (scenario 1) give a recognizer the lines coming up, so names and odd words come out right.
        Your own fine-tuned model (scenario 3) goes in the model box (a folder or a model name).</p></div>

    <div class="card"><h3>Extra help</h3>
      <label class="row"><input type="checkbox" id="fo-al" ${c.align.on ? "checked" : ""}><b>Script check</b> (scenario 2: “does the audio sound like the next words?”, good in songs)
        <select class="inp" id="fo-al-e">${engOpt(c.align.engine, e => e.kind === "align")}</select>
        weight <input class="inp" type="number" step="0.1" id="fo-al-w" value="${c.align.weight}" style="width:60px"></label>
      <label class="row"><input type="checkbox" id="fo-me" ${c.meaning.on ? "checked" : ""}><b>Meaning match</b> (same meaning, different words; small embedding model)
        <input class="inp" id="fo-me-m" value="${esc(c.meaning.model)}" style="width:170px"> <input class="inp" id="fo-me-u" value="${esc(c.meaning.url)}" placeholder="server (empty: on this Mac)" style="width:200px"></label>
      <label class="row"><input type="checkbox" id="fo-ll" ${c.llm.on ? "checked" : ""}><b>Decider</b> (a small LLM, asked only when it's unsure)
        <input class="inp" id="fo-ll-m" value="${esc(c.llm.model)}" style="width:150px"> <input class="inp" id="fo-ll-u" value="${esc(c.llm.url)}" style="width:220px"></label>
      <p class="muted small">Meaning match and the decider only add evidence; the follower still has to agree before it moves. Servers: Ollama / LM Studio on this Mac
        (http://127.0.0.1:11434/v1) or the workstation.</p></div>

    <div class="card"><h3>Audio</h3>
      <div class="row"><b style="width:150px">Vocal feed</b><select class="inp" id="fo-src"><option value="input" ${c.audio.source === "input" ? "selected" : ""}>an input</option>
        <option value="file" ${c.audio.source === "file" ? "selected" : ""}>a recording (rehearse the follower)</option></select>
        <select class="inp" id="fo-dev"><option value="${esc(c.audio.device)}">input ${esc(c.audio.device)}</option></select>
        <label class="row" style="gap:3px">channel <input class="inp" type="number" min="0" id="fo-ch" value="${c.audio.channel}" style="width:60px"></label>
        <input class="inp" id="fo-file" value="${esc(c.audio.file)}" placeholder="/path/to/recording.wav" style="width:240px"></div>
      <label class="row"><input type="checkbox" id="fo-rec" ${c.audio.record ? "checked" : ""}> Save what it hears (show folder › script › recordings): for testing later and for training your own model</label>
      <div class="row"><b style="width:150px">Band</b><span class="muted">planned: a second input following the band against rehearsal recordings</span></div>
      <p class="muted small">Channel 0 = mix everything down; 1, 2… = that channel of a multichannel interface. The first time, macOS asks to allow the microphone.</p></div>

    <div class="card"><h3>Resources</h3>
      <label class="row"><input type="checkbox" id="fo-local" ${c.local?.on !== false ? "checked" : ""}><b>Local model server</b>
        <span class="muted">runs Whisper / Parakeet / script check / meaning match on this Mac. It's started only when you start following
        with one of them, loads only those, and is stopped when you stop. Off: those recognizers aren't used.</span></label>
      <div class="row"><b style="width:150px">Show mode's live link</b><select class="inp" id="fo-link">
        <option value="following" ${c.link !== "always" ? "selected" : ""}>only while following</option>
        <option value="always" ${c.link === "always" ? "selected" : ""}>always while Show mode is open</option></select>
        <span class="muted small">the page's connection to the follower (tiny either way)</span></div>
      <p class="muted small">Nothing listens or runs a model until you press ▶ Start following. Apple's recognizer and Vosk run inside the app and use little power;
        Whisper and running several at once use the most.</p></div>

    <div class="row" style="margin:14px 0"><span class="grow"></span><button class="btn primary" id="fo-save">Save</button></div></div>`;

  $("#fo-master").onchange = async () => {
    if (!(await ask("Switch script follow off?", "It stops following, and the app stops loading any of it: Show mode goes back to exactly how it is without it. Your settings are kept.", "Switch off"))) { $("#fo-master").checked = true; return; }
    await post("follow_enable", {on: false}); location.hash = "#/follow"; location.reload();
  };
  $("#fo-show").onchange = e => { P.show = e.target.value; $("#fo-showon").checked = followOn(P.show); drawScriptInfo(); };
  $("#fo-showon").onchange = async e => {
    const r = await post("follow_show", {show: P.show, on: e.target.checked});
    if (!r.ok) return toast(r.out, "bad");
    FOLLOW_SHOWS.length = 0; FOLLOW_SHOWS.push(...r.shows); toast(r.out, "ok");
  };
  $("#fo-view").onclick = async () => { await savePrefs({run: Object.assign(runPrefs(), {view: "script"})}); go("#/run/" + encodeURIComponent(P.show)); };
  $("#fo-start").onclick = async () => { const r = await post("follow_start", {show: P.show}); if (!r.ok) return showOutput("Can't follow yet", r); FL.st = r.state; FL.show = null; FL.redraw(); };
  $("#fo-stop").onclick = async () => { await post("follow_stop", {}); FL.st = {running: false}; FL.redraw(); };
  dropZone($("#fo-up"), ".txt,.docx", async file => {
    const r = await post("follow_script", {show: P.show, name: file.name, data: await fileToB64(file)});
    toast(r.out, r.ok ? "ok" : "bad"); FL.show = null; drawScriptInfo();
  });
  $("#fo-comb").onchange = e => { readFollowForm(); c.combine = e.target.value; drawFollowPage(); };
  $$("[data-copy]").forEach(b => b.onclick = () => { readFollowForm(); const e = clone(eng[+b.dataset.copy]); e.id = e.kind + Math.random().toString(36).slice(2, 5); e.name += " (2)"; eng.push(e); P.avail[e.id] = P.avail[eng[+b.dataset.copy].id]; drawFollowPage(); });
  $$("[data-del]").forEach(b => b.onclick = () => { readFollowForm(); eng.splice(+b.dataset.del, 1); drawFollowPage(); });
  $("#fo-save").onclick = async () => { readFollowForm(); const r = await post("follow_save", {config: c}); toast(r.out, r.ok ? "ok" : "bad"); if (r.ok) { FOLLOW_LINK = c.link; followPage(S.gen); } };
  api("/api/follow/devices").then(d => {
    const sel = $("#fo-dev");
    if (sel && d.devices?.length) sel.innerHTML = d.devices.map(x => `<option value="${x.id}" ${String(c.audio.device) === x.id ? "selected" : ""}>${esc(x.name)}</option>`).join("");
  });
  drawScriptInfo();
}
const DEFAULT_IDS = ["typed", "apple", "whisper", "parakeet", "vosk", "ws", "align", "band"];
function readFollowForm() {
  const c = FL.cfgPage.c;
  c.mode = $("input[name=fo-mode]:checked")?.value || c.mode;
  c.combine = $("#fo-comb").value;
  $$("[data-slot]").forEach(s => c.slots[s.dataset.slot] = s.value);
  for (const slot of ["vote", "others"]) if ($(`[data-slotm="${slot}"]`)) c.slots[slot] = $$(`[data-slotm="${slot}"]:checked`).map(x => x.value);
  $$("[data-e]").forEach(x => { const e = c.engines[+x.dataset.e]; e[x.dataset.f] = x.type === "checkbox" ? x.checked : x.value; });
  Object.assign(c.verify, {late_after: +$("#fo-late").value, advance_min_conf: +$("#fo-minc").value, advance_delay: +$("#fo-delay").value});
  Object.assign(c.align, {on: $("#fo-al").checked, engine: $("#fo-al-e").value, weight: +$("#fo-al-w").value});
  Object.assign(c.meaning, {on: $("#fo-me").checked, model: $("#fo-me-m").value, url: $("#fo-me-u").value});
  Object.assign(c.llm, {on: $("#fo-ll").checked, model: $("#fo-ll-m").value, url: $("#fo-ll-u").value});
  c.local = Object.assign(c.local || {}, {on: $("#fo-local").checked});
  c.link = $("#fo-link").value;
  Object.assign(c.audio, {source: $("#fo-src").value, device: $("#fo-dev").value, channel: +$("#fo-ch").value, file: $("#fo-file").value, record: $("#fo-rec").checked});
}
async function drawScriptInfo() {
  const el = $("#fo-script"), show = FL.cfgPage.show;
  if (!el || !show) return;
  const [sc, dash] = await Promise.all([api("/api/follow/script?" + q({show})), api("/api/dash?" + q({show}))]);
  if (sc.missing) { el.innerHTML = "No script for this show yet."; return; }
  if (sc.ok === false) { el.innerHTML = `<span class="bad">${esc(sc.out)}</span>`; return; }
  const scenes = dash.analysis?.scenes || [];
  const placed = new Set(sc.anchors.filter(a => a.kind === "GO").map(a => String(a.num)));
  const missing = scenes.filter(s => !placed.has(String(s.n)));
  el.innerHTML = `<b>${esc(sc.name)}</b>: ${sc.lines.filter(l => l.kind === "line").length} spoken and ${sc.lines.filter(l => l.kind === "sung").length} sung lines, ${sc.words.length} words.
    GO places found for <b>${scenes.length - missing.length} of ${scenes.length}</b> scenes${missing.length ? ` (not yet: ${missing.slice(0, 12).map(s => s.n).join(", ")}${missing.length > 12 ? " …" : ""}; click a word in the script view to place one)` : ""}.
    Other cues placed: ${sc.anchors.filter(a => a.kind !== "GO").length}.`;
}
