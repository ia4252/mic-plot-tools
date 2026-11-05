"use strict";
// Show notes: things you don't have time to fix, to remember or fix while running. Stored on the PLOT INPUT's
// "Show notes" tab (from QL, to QL, ch, kind, note); make_sheets.py puts them on the run sheets in red.

const NOTE_KIND_INFO = {
  board: ["Board workaround", "The board isn't updated: what to do by hand (e.g. press GO twice, recall a scene by number, unmute by hand)."],
  mic: ["Mic / label", "A mic isn't what the board says: label is someone else, a spare pack, a dodgy mic, a channel swap."],
  remind: ["Reminder", "Something to remember while running: ride a level, watch for a late entrance, an early mic-up."],
  cue: ["Cue", "A cue that's different from the sheets: timing, a QLab cue run by hand, a cut cue."],
  fix: ["Fix later", "A to-do once there's time (after the show, at the next rehearsal). Shows on the dashboard until it's deleted."],
};
const NOTE_EXAMPLES = [
  ["board", "107 is cut but still on the board: after 106, press GO twice."],
  ["mic", "The mic labeled Cara is Dev until the switch at 112 (the switch doesn't happen)."],
  ["mic", "Ch 7 is on the spare pack (pack 19) tonight."],
  ["remind", "Eli comes in early on the 2nd verse: be ready to bring him up."],
  ["cue", "SQ3 is run by hand from QLab tonight."],
  ["fix", "Re-store 105 with ch3 as LEAD."],
];
async function loadNotes() { const r = await api("/api/notes?" + showQ()); return r.notes || []; }
async function saveNotes(notes, log) {
  const b = busy("Saving the show notes");
  const r = await post("notes_save", {show: S.show, notes, log});
  b.close();
  if (!r.ok) { showOutput("Not saved", r); return null; }
  toast(r.out, "ok");
  refreshTop();
  return r.notes;
}
const noteRange = n => !n.from ? "whole show" : n.to && n.to !== n.from ? `QL ${n.from}–${n.to}` : `QL ${n.from}`;
const noteBadge = k => `<span class="nbadge nk-${esc(k)}">${esc((NOTE_KIND_INFO[k] || NOTE_KIND_INFO.remind)[0])}</span>`;
// notes that apply to one scene (QL n): in their range
const notesAt = (notes, n) => notes.filter(x => x.from && +x.from <= n && n <= +(x.to || x.from));

// one note: add or edit. prefill = {from, to, ch, kind, note}; index = which note to replace (or -1 = new)
async function noteDialog(prefill = {}, index = -1, after) {
  const notes = await loadNotes();
  const n = Object.assign({from: "", to: "", ch: "", kind: "remind", note: ""}, index >= 0 ? notes[index] : prefill);
  const chans = (S.dash?.show === S.show ? S.dash.analysis?.board : null) || [];
  modal({title: index >= 0 ? "Edit show note" : "New show note", html: `
    <div class="choice" style="grid-template-columns:repeat(auto-fill,minmax(150px,1fr))">${Object.entries(NOTE_KIND_INFO).map(([k, [l, h]]) =>
      `<label title="${esc(h)}"><input type="radio" name="nk" value="${k}" ${n.kind === k ? "checked" : ""} hidden><b>${l}</b></label>`).join("")}</div>
    <p class="muted small" id="nk-help"></p>
    <div class="row"><label>From QL <input class="inp w4" id="n-from" value="${esc(n.from)}" placeholder="all"></label>
      <label>to QL <input class="inp w4" id="n-to" value="${esc(n.to)}" placeholder="same"></label>
      <label>Channel <select class="inp" id="n-ch"><option value="">—</option>${chans.map(c => `<option ${+n.ch === c ? "selected" : ""}>${c}</option>`).join("")}
        ${n.ch && !chans.includes(+n.ch) ? `<option selected>${esc(n.ch)}</option>` : ""}</select></label></div>
    <p class="muted small">Leave “from” empty for a note about the whole show. A range shows on its first and last scene in the run sheets, and on every scene in Show mode. A channel puts a red ⚠ on that mic in the Mic Grid.</p>
    <label><b>Note</b><textarea class="inp full" rows="3" id="n-note" placeholder="">${esc(n.note)}</textarea></label>
    <details class="small" style="margin-top:8px"><summary class="muted">Examples</summary><ul>${NOTE_EXAMPLES.map(([k, t]) => `<li>${noteBadge(k)} ${esc(t)}</li>`).join("")}</ul></details>`,
    onOpen: m => {
      const help = () => { const k = $("input[name=nk]:checked", m).value; $("#nk-help", m).textContent = NOTE_KIND_INFO[k][1]; };
      $$("input[name=nk]", m).forEach(r => r.onchange = help);
      help();
      setTimeout(() => $("#n-note", m).focus(), 50);
    },
    buttons: [...(index >= 0 ? [{label: "Delete", danger: true, onClick: async () => {
        const rest = notes.filter((_, i) => i !== index);
        const r = await saveNotes(rest, `Show note deleted: ${notes[index].note.slice(0, 60)}`);
        if (r && after) after(r);
      }}] : []), {label: "Cancel"}, {label: "Save", primary: true, onClick: async m => {
        const x = {from: $("#n-from", m).value.trim(), to: $("#n-to", m).value.trim(), ch: $("#n-ch", m).value,
          kind: $("input[name=nk]:checked", m).value, note: $("#n-note", m).value.trim()};
        if (!x.note) { toast("Write the note first", "bad"); return false; }
        if ((x.from && !/^\d+$/.test(x.from)) || (x.to && !/^\d+$/.test(x.to))) { toast("QL numbers only", "bad"); return false; }
        if (x.to && !x.from) x.from = x.to;
        if (x.from && x.to && +x.to < +x.from) { toast("“to” is before “from”", "bad"); return false; }
        const list = notes.slice();
        if (index >= 0) list[index] = x; else list.push(x);
        const r = await saveNotes(list, `Show note ${index >= 0 ? "changed" : "added"}: ${noteRange(x)} ${x.note.slice(0, 60)}`);
        if (!r) return false;
        if (after) after(r);
      }}]});
}
// a list of notes with edit buttons (index = position in the full list)
function notesList(all, only) {
  const items = all.map((n, i) => [n, i]).filter(([n]) => !only || only(n));
  if (!items.length) return "";
  return `<ul class="list nlist">${items.map(([n, i]) => `<li class="click" data-note="${i}">${noteBadge(n.kind)} <b>${esc(noteRange(n))}${n.ch ? " · ch" + esc(n.ch) : ""}</b>
    <div>${esc(n.note)}</div></li>`).join("")}</ul>`;
}
function bindNotesList(el, after) {
  $$("[data-note]", el).forEach(li => li.onclick = () => noteDialog({}, +li.dataset.note, after));
}
