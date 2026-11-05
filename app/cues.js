"use strict";
// Importing a sound / projection cue sheet: see where each cue would go, move any, then put them in the
// PLOT INPUT's sq / pq columns (cues_import.py does the work).

const CUE_WHY = {kept: ["already there", "This cue number is already in that scene: it stays there"],
  page: ["by page", "The last scene starting at or before its page"], "page+text": ["page + text", "Its page, and its GO / description matches this scene"],
  moved: ["moved", "You moved it"], "no page": ["no page", "The cue sheet has no page for it: pick a scene"]};

async function cueImportDialog(sheet, after) {
  const moves = {};
  let r = await post("cues_preview", {show: S.show, sheet, moves});
  if (!r.ok) return showOutput("Can't read the cue sheet", r);
  const draw = m => {
    const opts = r.scenes.map(s => `<option value="${s.n}">${s.n} · ${esc(s.title)}${s.page ? " (p" + esc(s.page) + ")" : ""}</option>`).join("");
    const check = r.cues.filter(c => c.why !== "kept" && c.why !== "moved").length;
    $(".mb", m).innerHTML = `<p class="muted" style="margin-top:0"><b>${esc(sheet.split("/").pop())}</b>: ${r.cues.length} cues.
      ${check ? `<span class="warn"><b>${check}</b> placed by page: check them (a page can start in one scene and end in the next).</span>` : "Every cue is already in the plot: only the wording may change."}
      Change a scene to move a cue. The cue sheet replaces every SQ / PQ line in the plot.</p>
      <div class="prev" style="max-height:52vh"><table class="t"><tr><th>Cue</th><th>Pg</th><th>What</th><th>Taken on</th><th>Scene</th><th></th></tr>
      ${r.cues.map(c => `<tr class="${c.why === "page" || c.why === "page+text" || c.why === "no page" ? "cuecheck" : ""}"><td><b>${esc(c.key)}</b></td><td>${esc(c.act ? c.act + "." : "")}${esc(c.page)}</td>
        <td>${esc(c.what)}</td><td class="small muted">${esc(c.when)}</td>
        <td><select class="inp" data-move="${esc(c.key)}"><option value="">— not placed —</option>${opts}</select></td>
        <td><span class="badge" title="${esc((CUE_WHY[c.why] || ["", ""])[1])}">${esc((CUE_WHY[c.why] || [c.why])[0])}</span></td></tr>`).join("")}</table></div>
      <h4 style="margin:12px 0 4px">What changes in the plot (${r.changes.length} scene${r.changes.length === 1 ? "" : "s"})</h4>
      ${r.changes.length ? `<div class="prev" style="max-height:22vh"><table class="t">${r.changes.map(ch => `<tr><td>QL ${ch.n}</td><td>${esc(ch.title)}</td><td class="mono">${ch.kind}</td>
        <td class="small"><span class="muted">${esc(ch.old.replace(/\n/g, " / ")) || "—"}</span><br>→ <b>${esc(ch.new.replace(/\n/g, " / ")) || "—"}</b></td></tr>`).join("")}</table></div>` :
        `<p class="ok">Nothing changes: the plot already has these cues.</p>`}`;
    r.cues.forEach(c => { const s = $(`[data-move="${CSS.escape(c.key)}"]`, m); if (s) s.value = c.n ?? ""; });
    $$("[data-move]", m).forEach(s => s.onchange = async () => {
      moves[s.dataset.move] = s.value;
      const x = await post("cues_preview", {show: S.show, sheet, moves});
      if (x.ok) { r = x; draw(m); }
    });
  };
  modal({title: "Import the cue sheet", wide: true, onOpen: draw, buttons: [{label: "Cancel"}, {label: "Put them in", primary: true, onClick: async () => {
    const o = buildOpts();
    const b = busy("Putting the cues in and remaking the files");
    const x = await post("cues_apply", {show: S.show, sheet, moves, out: o.out || "", base: o.base || ""});
    b.close();
    if (!x.ok) { showOutput("Not done", x); return false; }
    toast(x.out, "ok", 6000);
    refreshTop();
    if (after) after();
  }}]});
}
