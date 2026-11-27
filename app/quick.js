"use strict";
// Quick changes: small edits right before a show (a mic in one scene, a sound cue, cut / add a scene), each
// saved straight away, then the files are remade and compared with a snapshot of what's on the board.
// The right side lists what to do on the console by hand, so you don't need to load a new file.

const QK = {v: null, n: null, done: {}};
const Q_STATES = [["ON", "on"], ["LEAD", "lead"], ["LINE", "line"], ["OFF", "off"], ["SWITCH", "sw"], ["OUT", "out"],
  ["ON-OFF", "↘"], ["OFF-ON", "↗"], ["ON-OFF-ON", "↕"]];

async function quickPage(v, g) {
  v.innerHTML = `<div class="page"><div class="empty"><span class="spin"></span></div></div>`;
  const r = await api("/api/quick?" + showQ());
  if (g !== S.gen) return;
  QK.el = v;
  QK.v = r;
  try { QK.done = JSON.parse(localStorage.getItem("qdone:" + S.show) || "{}"); } catch (e) { QK.done = {}; }
  if (QK.n === null || !(r.rows || []).some(x => x.n === QK.n)) QK.n = r.rows?.[0]?.n ?? null;
  if (S.jumpQuick) { QK.n = S.jumpQuick; S.jumpQuick = null; }
  drawQuick();
}
function qSaveDone() { try { localStorage.setItem("qdone:" + S.show, JSON.stringify(QK.done)); } catch (e) { /* ignore */ } }

function drawQuick() {
  const r = QK.v, v = QK.el;
  if (!r.rows) { v.innerHTML = `<div class="page"><div class="card">This show has no PLOT INPUT yet.</div></div>`; return; }
  const row = r.rows.find(x => x.n === QK.n) || r.rows.find(x => x.n > QK.n) || r.rows[r.rows.length - 1];
  QK.n = row.n;
  const snapKey = r.snapshot ? String(r.snapshot.mtime) : "";
  if (QK.done._snap !== snapKey) QK.done = {_snap: snapKey};
  v.innerHTML = `<div class="page"><div class="qk">
    <section class="card qleft">
      <h3>Make a change <span class="sub">saved right away; the sheets and scene file are remade</span></h3>
      <p class="muted small" style="margin:-4px 0 10px">Quick changes and the <b>Mic plot</b> tab edit the same plot, any time. The difference:
        here each change is saved straight away (with Undo), the sheets and board scenes are remade, and the right side lists what to do
        <b>on the board by hand</b>. In Mic plot you edit lots at once and Save when you're done. Cues and notes never change the board.
        In Show mode, <b>✎ Cue / note</b> does the same for the scene you're on.</p>
      <div class="row" style="margin-bottom:10px">
        <button class="btn" id="q-prev" title="Previous scene">◀</button>
        <select class="inp grow" id="q-scene">${r.rows.map(x => `<option value="${x.n}" ${x.n === row.n ? "selected" : ""}>${x.n} · ${esc(x.title)}</option>`).join("")}</select>
        <button class="btn" id="q-next" title="Next scene">▶</button>
      </div>
      <h4 class="qh">Mics in QL ${row.n}</h4>
      <table class="qmics">${Object.entries(row.mics).map(([ch, raw]) => {
        const st = (raw.trim().split(/\s+/)[0] || "OUT").toUpperCase();
        const who = raw.split("|")[0].trim().split(/\s+/).slice(1).join(" ");
        return `<tr><td class="qch">ch${ch}</td><td class="qwho" title="${esc(raw)}">${esc(who) || `<span class="muted">${st === "OUT" ? "" : "(same as above)"}</span>`}</td>
          <td class="qst">${Q_STATES.map(([s, l]) => `<button class="st-${s} ${st === s ? "on" : ""}" data-mic="${ch}" data-st="${s}" title="${s}">${l}</button>`).join("")}</td>
          <td><button class="btn small ghost" data-name="${ch}" title="Change who">✎</button></td></tr>`;
      }).join("")}</table>
      <h4 class="qh">Cues and text</h4>
      <div class="qtext">
        <label>Sound cues (SQ) <span class="muted small">one per line, e.g. SQ12: Thunder (1.4)</span><textarea class="inp full" rows="2" data-k="sq">${esc(row.sq)}</textarea></label>
        <label>Projection cues (PQ)<textarea class="inp full" rows="2" data-k="pq">${esc(row.pq)}</textarea></label>
        <label>GO cue<textarea class="inp full" rows="2" data-k="cue">${esc(row.cue)}</textarea></label>
        <div class="row"><label class="grow">Scene name<input class="inp full" data-k="scene" value="${esc(row.title)}"></label>
          <label style="width:90px">Page<input class="inp full" data-k="page" value="${esc(row.page)}"></label></div>
        <label>Notes<textarea class="inp full" rows="2" data-k="notes">${esc(row.notes)}</textarea></label>
        <button class="btn primary" id="q-savetext" disabled>Save text changes</button>
      </div>
      <h4 class="qh">Show notes here <button class="btn small" id="q-note" style="margin-left:6px">+ Note</button></h4>
      <div class="qnotes">${notesList(r.show_notes || [], n => n.from && +n.from <= row.n && row.n <= +(n.to || n.from)) ||
        `<p class="muted small">None. Use a note for anything you can't fix now: a board workaround, a mic that isn't what its label says, a reminder.</p>`}</div>
      <h4 class="qh">Scene</h4>
      <div class="row"><button class="btn danger" id="q-cut">Cut QL ${row.n}</button><button class="btn" id="q-add">+ Add a scene after it</button></div>
      <p class="muted small">Cutting keeps every other scene's QL number, so the board only loses this one.</p>
    </section>
    <section class="card qright">
      <h3>On the board ${r.major ? `<span class="pill warn">${r.major} scene${r.major > 1 ? "s" : ""} to change</span>` : r.snapshot ? `<span class="pill ok">mics match</span>` : ""}</h3>
      ${!r.snapshot ? `<div class="qsnap">
          <p><b>First, tell the app what's on the board.</b> It can't read the console, so it keeps a snapshot of the scene file you last loaded and compares with that.</p>
          <p>Say whether the board has the current scene file, or pick the file you loaded earlier (e.g. from your USB stick).</p>
          <button class="btn primary" id="q-set">Tell it what's on the board…</button></div>` :
        `${boardSummary(r)}<p class="small" style="margin:4px 0 10px"><button class="linkbtn" id="q-set">what I loaded…</button> · <button class="linkbtn" id="q-hist">scene file history…</button></p>
        ${(() => {
          const card = s => `<div class="qstep ${s.kind}">
            <div class="qsh"><b>${esc(s.head)}</b></div>
            <ol>${s.steps.map(t => `<li>${esc(t)}</li>`).join("")}</ol>
            <div class="row"><button class="btn small primary" data-byhand="${s.n}" title="You did this on the console: the app counts this scene as on the board now">✓ Done on the board</button>
            ${s.minor ? "" : `<button class="btn small" data-noteit="${s.n}" title="Can't do it now? Keep a show note so you remember while running">Not now: note it</button>`}</div></div>`;
          const bh = Object.entries(r.snapshot.by_hand || {}).sort((x, y) => x[0] - y[0]);
          const major = r.steps.filter(s => !s.minor), minor = r.steps.filter(s => s.minor);
          return (bh.length ? `<details class="qminor"><summary>Done on the board by hand (${bh.length})</summary>${bh.map(([n, t]) =>
              `<div class="row small"><b>QL ${n}</b><span class="muted">${esc(t)}</span><button class="btn small" data-unhand="${n}">Not done after all</button></div>`).join("")}</details>` : "") +
            (major.length ? major.map(card).join("") : `<p class="ok"><b>${minor.length ? "Mics all match. ✓" : "Nothing to do on the board. ✓"}</b></p>
              <p class="muted small">Sound / projection cue changes don't touch the board, unless a scene gains or loses its first one (then its title's ~ changes).</p>`) +
            (minor.length ? `<details class="qminor"><summary>Optional: titles / comments only (${minor.length} scene${minor.length > 1 ? "s" : ""})</summary>
              <p class="muted small">Only the scene list's text differs (e.g. the ~ for a QLab cue, or the GO cue as the comment). Recalling works the same either way.</p>${minor.map(card).join("")}</details>` : "");
        })()}
        ${r.tip ? `<p class="warn small">${esc(r.tip)}</p>` : ""}
        <details class="qhow"><summary>How to do these on the QL5</summary><ul>${r.how_to.map(t => `<li>${esc(t)}</li>`).join("")}</ul></details>
        <div class="row" style="margin-top:12px">
          <button class="btn" id="q-snap" ${r.steps.length ? "" : "disabled"} title="You loaded the current scene file onto the board (or did every step)">I loaded the current scene file</button>
          <a class="btn" href="#/print/${encodeURIComponent(S.show)}">⎙ Reprint</a></div>`}
      <h4 class="qh">Plot changes since it was loaded</h4>
      ${r.log.length ? `<ul class="list">${r.log.map((l, i) => `<li class="small"><span class="muted">${esc(l.time.slice(11))}</span> ${esc(l.text)}
        ${i === r.log.length - 1 && l.backup ? ` <button class="btn small" id="q-undo">Undo</button>` : ""}</li>`).join("")}</ul>` : `<p class="muted small">None yet.</p>`}
    </section></div></div>`;

  const go = n => { QK.n = n; drawQuick(); };
  const idx = r.rows.findIndex(x => x.n === row.n);
  $("#q-scene").onchange = e => go(+e.target.value);
  $("#q-prev").onclick = () => idx > 0 && go(r.rows[idx - 1].n);
  $("#q-next").onclick = () => idx < r.rows.length - 1 && go(r.rows[idx + 1].n);
  $$("[data-mic]", v).forEach(b => b.onclick = () => qEdit({op: "mic", n: row.n, ch: +b.dataset.mic, state: b.dataset.st}));
  $$("[data-name]", v).forEach(b => b.onclick = () => {
    const ch = b.dataset.name, raw = row.mics[ch];
    const st = (raw.trim().split(/\s+/)[0] || "ON").toUpperCase();
    modal({title: `Who's on ch${ch} in QL ${row.n}?`, html: `<p class="muted">Name and (role), e.g. <i>Ana (Queen)</i>. For a switch: <i>Eli > Gus</i>. Blank = same as the scene above.</p>
      <input class="inp full" id="qn" value="${esc(raw.split("|")[0].trim().split(/\s+/).slice(1).join(" "))}">`,
      buttons: [{label: "Cancel"}, {label: "Save", primary: true, onClick: m => qEdit({op: "mic", n: row.n, ch: +ch, state: st === "OUT" && $("#qn", m).value.trim() ? "ON" : st, name: $("#qn", m).value})}]});
  });
  const fields = $$("[data-k]", v);
  const changed = () => fields.filter(f => f.value.trim() !== String(row[f.dataset.k === "scene" ? "title" : f.dataset.k] || "").trim());
  fields.forEach(f => f.oninput = () => { $("#q-savetext").disabled = !changed().length; });
  $("#q-savetext").onclick = async () => {
    for (const f of changed()) if (!(await qEdit({op: "text", n: row.n, kind: f.dataset.k, value: f.value}, true))) break;
    drawQuick();
  };
  $("#q-cut").onclick = () => {
    const prev = r.rows[idx - 1], next = r.rows[idx + 1];
    modal({title: `Cut QL ${row.n}?`, html: `<p><b>${esc(row.title)}</b> comes out of the plot and the sheets. Every other scene keeps its number. You can undo it here.</p>
      ${prev && next ? `<label class="row" style="gap:6px"><input type="checkbox" id="q-cutnote" checked> Add a show note on QL ${prev.n}: “after ${prev.n}, press GO twice to get to ${next.n}” (for while it's still on the board)</label>` : ""}`,
      buttons: [{label: "Cancel"}, {label: "Cut it", danger: true, onClick: async m => {
        const withNote = $("#q-cutnote", m)?.checked;
        if (!(await qEdit({op: "cut", n: row.n}))) return;
        if (withNote) {
          const notes = await loadNotes();
          notes.push({from: String(prev.n), to: String(prev.n), ch: "", kind: "board",
            note: `${row.n} (${row.title}) is cut but still on the board: after ${prev.n}, press GO twice to get to ${next.n}.`});
          if (await saveNotes(notes, `Show note: GO twice after ${prev.n} (${row.n} cut)`)) quickPage(QK.el, S.gen);
        }
      }}]});
  };
  $("#q-note").onclick = () => noteDialog({from: String(row.n), to: String(row.n)}, -1, () => quickPage(QK.el, S.gen));
  bindNotesList(v, () => quickPage(QK.el, S.gen));
  $$("[data-noteit]", v).forEach(b => b.onclick = () => {
    const st = r.steps.find(s => String(s.n) === b.dataset.noteit);
    const what = st.steps.filter(t => !/^(Recall|Store) /.test(t)).join("; ");
    noteDialog({from: String(st.n), to: String(st.n), kind: "board",
      note: `Board not updated for QL ${st.n}: ${what}. Do it by hand during the scene.`}, -1, () => quickPage(QK.el, S.gen));
  });
  $("#q-add").onclick = () => modal({title: `New scene after QL ${row.n}`, html: `<label>Scene name<input class="inp full" id="qa"></label>
    <p class="muted small">It starts with every mic offstage: set the mics after adding it. If there's a free number after ${row.n} (e.g. from a cut scene) it uses it; otherwise the app asks before moving later scenes.</p>`,
    buttons: [{label: "Cancel"}, {label: "Add", primary: true, onClick: async m => { const t = $("#qa", m).value.trim(); if (!t) return false; qAdd(row.n, t); }}]});
  const byHand = async (n, done) => {
    const b = busy("Saving"); const x = await post("quick_byhand", {show: S.show, scenes: [n], done}); b.close();
    if (!x.ok) return showOutput("Not saved", x);
    QK.v = x.view; drawQuick(); toast(x.out, "ok");
  };
  $$("[data-byhand]", v).forEach(b => b.onclick = () => byHand(+b.dataset.byhand, true));
  $$("[data-unhand]", v).forEach(b => b.onclick = () => byHand(+b.dataset.unhand, false));
  const qh = $("#q-hist");
  if (qh) qh.onclick = () => boardHistoryDialog(async () => { QK.v = await api("/api/quick?" + showQ()); drawQuick(); }, () => QK.v);
  const snap = $("#q-snap");
  if (snap) snap.onclick = async () => {
    const sure = !r.snapshot || await ask("Did you load the current scene file?", "Only if you loaded it onto the console (or every step on this list is done). The app will then treat the current scene file as what's on the board, from today.", "Yes, it's on the board");
    if (!sure) return;
    const b = busy("Taking the snapshot"); const x = await post("quick_snapshot", {show: S.show}); b.close();
    if (!x.ok) return toast(x.out, "bad");
    QK.v = x.view; QK.done = {}; qSaveDone(); drawQuick(); toast("Snapshot taken", "ok");
  };
  const qs = $("#q-set");
  if (qs) qs.onclick = () => boardSnapshotDialog(x => { QK.v = x.view; QK.done = {}; qSaveDone(); drawQuick(); });
  const un = $("#q-undo");
  if (un) un.onclick = async () => {
    const o = buildOpts();
    const b = busy("Undoing"); const x = await post("quick_undo", {show: S.show, out: o.out || "", base: o.base || ""}); b.close();
    if (!x.ok) return showOutput("Undo", x);
    QK.v = x.view; drawQuick(); refreshTop(); toast(x.out, "ok");
  };
}
async function qEdit(op, quiet) {
  const o = buildOpts();
  const b = busy("Saving and remaking the files");
  const x = await post("quick_edit", Object.assign({show: S.show, out: o.out || "", base: o.base || ""}, op));
  b.close();
  if (x.renumber) return false;
  if (!x.ok) { if (x.view) { QK.v = x.view; drawQuick(); } showOutput("Not done", {ok: false, out: x.out}); return false; }
  QK.v = x.view;
  refreshTop();
  if (!quiet) { drawQuick(); toast(x.out, "ok"); }
  return true;
}
async function qAdd(after, title, renumber = false) {
  const o = buildOpts();
  const b = busy("Adding the scene");
  const x = await post("quick_edit", {show: S.show, out: o.out || "", base: o.base || "", op: "add", n: after, title, renumber});
  b.close();
  if (x.renumber) {
    const k = x.renumber;
    if (await ask("Move later scenes?", `There's no free QL number after ${after}, so adding a scene here moves <b>QL ${k.first}–${k.last} up by one (${k.count} scenes)</b>.
      On the board that means re-storing or reloading all of them, so it's not a quick change.<br><br>
      Often easier: put what happens into the scene before or after, or add it where a cut scene left a gap.`, "Move them anyway", true))
      return qAdd(after, title, true);
    return;
  }
  if (!x.ok) return showOutput("Not added", x);
  QK.v = x.view;
  QK.n = (x.view.rows.find(rw => rw.title === title && rw.n > after) || {}).n ?? QK.n;
  refreshTop(); drawQuick(); toast(x.out, "ok");
}
