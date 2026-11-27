"use strict";
// Show mode options shared by the scene view and the run sheet: scrolling, highlight colors, names,
// grouped mid-scene changes, how QLab cues and their "taken on" text are shown. Saved with the other
// Show mode settings (⚙).

const SHOW_DEFAULTS = {scroll: "center", curColor: "#2f5bd3", nextColor: "#2f9e4f", prevColor: "#8a8a8a", qlabColor: "#f08a24",
  names: "actor", midGroups: "both", cueGo: "inline", showAll: false, mergeCues: false, micStrip: "off", strips: {}, stripScale: {}, stripOrder: true};

// Mics as a small strip of every channel in the plot's colors (green on, blue lead, purple one line, yellow
// onstage off, red going down …) instead of / as well as names. Each column has its own setting and size:
//   up / down / on / off (mics columns): off = names, all = a strip only where it would say "ALL ON / ALL OFF (except …)",
//   always = a strip, both = a strip with the names under it; switches / leads: off, always, both.
const STRIP_MODES = [["off", "Names"], ["all", "Strip instead of “ALL …”"], ["always", "Strip"], ["both", "Strip + names"]];
const STRIP_MODES_SHORT = [["off", "Names"], ["always", "Strip"], ["both", "Strip + names"]];
const STRIP_COLS = [["up", "Mics up"], ["down", "Mics down"], ["on", "Mics on (On now)"], ["off", "Mics off onstage (On now)"],
  ["switches", "Mic switches"], ["leads", "Leads, lines & solos"]];
const MIC_COLS = ["up", "down", "on", "off"];
function stripMode(key) {
  const st = so().strips || {};
  return st[key] || (MIC_COLS.includes(key) ? so().micStrip || "off" : "off");
}
const stripScale = key => (so().stripScale || {})[key] || 1;
// the strip, or the words, or both, for one column. allWords: the words would say ALL … here
function stripOr(key, words, allWords, strip) {
  const m = stripMode(key);
  if (m === "off" || (m === "all" && !allWords)) return words;
  const st = strip();
  if (!st) return words;
  return m === "both" && words ? st + `<div class="csw">${words}</div>` : st;
}
// the order lines are said in a scene ("1st: …", "2nd: …"): channel -> 1, 2 …
function lineOrder(x) {
  const o = {};
  for (const l of x.lines || []) {
    const m = String(l.text || "").match(/^(\d+)(st|nd|rd|th)\b/i);
    if (!m) continue;
    for (const i of l.group ? l.idx : [l.i]) if (o[i] === undefined) o[i] = +m[1];
  }
  return o;
}
// kind: "up" (coming up, in their color), "down" (going down, red), "now" (every channel that's on, a green bar =
// just came up), "off" (onstage, mic off; red = just went down), "switches" (a switch in this scene), "leads"
// (lead, one line, solo, on / off during the scene). Others are faint. nm(i) = the name for the tooltip.
function chanStrip(a, s, x, kind, nm, key) {
  const up = new Set(x.up), dn = new Set(x.down), on = new Set(x.on);
  const offSt = ["OFF", "SWITCH", "OFF-ON", "OFF-ON-OFF"];
  const sw = new Map((x.sw || []).map(w => [w.i, w]));
  const lead = new Set((x.lines || []).flatMap(l => l.group ? l.idx : [l.i]));
  const order = so().stripOrder !== false ? lineOrder(x) : {};
  const mics = ["up", "down", "now", "off"].includes(kind);
  const midMarks = so().midMarks !== false, byChange = so().leadsStripColor === "change";
  // what happens to a mic during the scene: comes on (light green, dashed), goes off (light red, dashed), both
  const midCls = st => ({"OFF-ON": "cs-gon", "ON-OFF": "cs-goff", "ON-OFF-ON": "cs-gboth", "OFF-ON-OFF": "cs-gboth"})[st];
  const midTip = st => ({"OFF-ON": " · comes ON during the scene", "ON-OFF": " · goes OFF during the scene",
    "ON-OFF-ON": " · goes off, then on again", "OFF-ON-OFF": " · comes on, then off again"})[st] || "";
  let any = false;
  const boxes = a.board.map((b, i) => {
    const st = s.cells[i][0];
    let cls = "cs-dim", tip = midTip(st);
    if (kind === "leads" && byChange && (st === "LEAD" || st === "LINE" || MID_SYM[st] || lead.has(i))) cls = midCls(st) || "cs-gray";
    else
    if (kind === "up" && up.has(i)) cls = "st-" + st;
    else if (kind === "down" && dn.has(i)) cls = "cs-dn";
    else if (kind === "now" && on.has(i)) cls = "st-" + st + (up.has(i) ? " cs-up" : "");
    else if (kind === "off" && dn.has(i)) cls = "cs-dn";
    else if (kind === "off" && !on.has(i) && offSt.includes(st)) cls = "st-" + st;
    else if (kind === "switches" && sw.has(i)) { cls = "st-SWITCH"; tip = ` · ${sw.get(i).frm} → ${sw.get(i).to}`; }
    else if (kind === "leads" && (st === "LEAD" || st === "LINE" || MID_SYM[st] || lead.has(i))) cls = "st-" + st;
    // mics strips: a mic that comes on / goes off during the scene keeps its color here with a dashed green / red
    // outline (or, if it'd be faint, a light green / red box), and gets its number in the scene's order
    if (mics && midMarks && midCls(st)) cls = cls === "cs-dim" ? midCls(st) : cls + " " + midCls(st) + "-b";
    if (cls !== "cs-dim") any = true;
    const who = st === "OUT" ? "not used" : nm(i);
    const ord = order[i] !== undefined && cls !== "cs-dim" ? `<sup class="cso">${order[i]}</sup>` : "";
    return `<i class="cs ${cls}" title="Ch${b} ${esc(who)} · ${esc(st)}${esc(tip)}${order[i] !== undefined ? ` · ${order[i]} in the scene's order` : ""}">${b}${ord}</i>`;
  }).join("");
  if (!any && (kind === "switches" || kind === "leads")) return "";
  const z = key ? stripScale(key) : 1;
  return `<span class="cstrip" style="--pr:${Math.min(a.board.length, 12)}${z !== 1 ? `;font-size:${z}em` : ""}">${boxes}</span>`;
}

// "Merge SQ / PQ into the GO cue": a scene's QLab cues (SQ, PQ ...) aren't listed on their own; the GO cue
// gets a tag instead, "+ SQ" or "+ SQ×2, PQ" (they happen around / during it). A view setting only: the
// PLOT INPUT keeps every cue. Scenes with no GO cue keep their QLab cues listed.
// -> {cues: the lines to show, tag: "+ SQ×2" or ""}; the tag goes after cues[0]
function mergeCues(go, extra, qlab, on) {
  if (!on || !go.length) return {cues: [...go, ...extra], tag: ""};
  const isQ = t => qlab.find(q => t.toUpperCase().startsWith(q));
  const n = {};
  for (const t of extra) { const q = isQ(t); if (q) n[q] = (n[q] || 0) + 1; }
  const tag = Object.entries(n).map(([q, k]) => k > 1 ? `${q}×${k}` : q).join(", ");
  return {cues: [...go, ...extra.filter(t => !isQ(t))], tag: tag ? "+ " + tag : ""};
}
const mergeTagHTML = tag => tag ? ` <span class="qmerge">${esc(tag)}</span>` : "";
const SCROLL_MODES = [["off", "No auto-scroll"], ["visible", "Only when it goes off screen"], ["center", "Keep it in the middle"],
  ["near", "Near the top (2 above)"], ["top", "At the top"]];
const NAME_MODES = [["actor", "Actor"], ["character", "Character"], ["actor (character)", "Actor (character)"], ["character (actor)", "Character (actor)"]];
const so = () => Object.assign({}, SHOW_DEFAULTS, runPrefs());

// each cell's character: the role written in that cell, else the last one written for that actor on that channel
function fillRoles(a) {
  if (a._roles) return;
  a.board.forEach((b, i) => {
    let who = null, role = "";
    for (const s of a.scenes) {
      const c = s.cells[i];
      if (c[1] !== who) { who = c[1]; role = ""; }
      if (c[2]) role = c[2]; else if (role && c[0] !== "SWITCH") c[2] = role;
    }
  });
  a._roles = true;
}
function nameOf(s, i) {
  const who = s.cells[i][1] || "?", role = s.cells[i][2] || "";
  const m = so().names;
  if (m === "character") return role || who;
  if (m === "actor (character)") return role ? `${who} (${role})` : who;
  if (m === "character (actor)") return role ? `${role} (${who})` : who;
  return who;
}
// keep the current row / scene in view the way the setting says
function scrollCurrent(box, el, header = 0) {
  const mode = so().scroll;
  if (!box || !el || mode === "off") return;
  const top = el.offsetTop - header;
  let to;
  if (mode === "visible") {
    const a = box.scrollTop, b = a + box.clientHeight;
    if (el.offsetTop - header >= a && el.offsetTop + el.offsetHeight <= b) return;
    to = top - box.clientHeight / 3;
  } else if (mode === "center") to = top - (box.clientHeight - header - el.offsetHeight) / 2;
  else if (mode === "top") to = top;
  else {                                              // near the top: two rows above it stay in view
    let above = 0, p = el.previousElementSibling;
    for (let k = 0; k < 2 && p; k++, p = p.previousElementSibling) above += p.offsetHeight;
    to = top - above;
  }
  box.scrollTo({top: Math.max(0, to), behavior: "smooth"});
}
function showColorVars(el) {
  const p = so();
  el.style.setProperty("--cur", p.curColor);
  el.style.setProperty("--nxt", p.nextColor);
  el.style.setProperty("--prv", p.prevColor);
  el.style.setProperty("--qlab", p.qlabColor);
}
// several mics changing together (same state, same "when"): one line. nameFn(i) -> "Ch3 Cara"
function groupText(l, nameFn) {
  const names = l.idx.map(nameFn).join(", ");
  const other = l.st === "ON" ? (l.after.length ? "ALL OFF except " + l.after.map(nameFn).join(", ") : "ALL OFF")
    : (l.rest.length ? "ALL ON except " + l.rest.map(nameFn).join(", ") : "ALL ON");
  const m = so().midGroups;
  return m === "list" ? names : m === "except" ? other : `${names} (${other})`;
}
function groupLines(lines, on, n) {
  const out = [], seen = new Map();
  for (const l of lines) {
    if (!l.mid) { out.push(l); continue; }
    const key = l.sym + "|" + l.text + "|" + (l.page || "");
    if (seen.has(key)) { seen.get(key).idx.push(l.i); continue; }
    const g = Object.assign({}, l, {idx: [l.i]});
    seen.set(key, g);
    out.push(g);
  }
  for (const g of seen.values()) {
    if (g.idx.length < 2) continue;
    g.group = true;
    g.st = g.sym === "↘" || g.text.startsWith("on at") ? "ON" : "OFF";
    const after = g.st === "ON" ? [...on].filter(i => !g.idx.includes(i)) : [...new Set([...on, ...g.idx])];
    g.after = after.sort((x, y) => x - y);
    g.rest = [...Array(n).keys()].filter(i => !after.includes(i));
  }
  return out;
}
// the "taken on" text of a QLab cue ("SQ1: Camera click (1.41) | Tribe: ..."), in the chosen place
function cueGoHTML(go) {
  const m = so().cueGo;
  if (!go || m === "off") return "";
  return m === "below" ? `<div class="cuego">${esc(go)}</div>` : `<span class="cuego">: ${esc(go)}</span>`;
}

async function setStrip(key, {mode, scale}) {
  const p = runPrefs(), st = Object.assign({}, p.strips || {}), sc = Object.assign({}, p.stripScale || {});
  if (mode !== undefined) st[key] = mode;
  if (scale !== undefined) sc[key] = scale;
  await savePrefs({run: Object.assign(p, {strips: st, stripScale: sc})});
}
// every column's strip setting in one place (also in each run sheet column's menu)
function stripDialog(redraw) {
  modal({title: "Strips", html: `<p class="muted small">Show a column as a strip of every channel in the plot's colors (green on, blue lead, purple one line,
    yellow onstage off, red going down / switch). Hover a box for who it is. Used in the run sheet and Show mode (Scene view, coming up).</p>
    <table class="et">${STRIP_COLS.map(([k, l]) => `<tr><td>${l}</td><td><select class="inp" data-sm="${k}">${(MIC_COLS.includes(k) ? STRIP_MODES : STRIP_MODES_SHORT).map(([v, t]) =>
      `<option value="${v}" ${stripMode(k) === v ? "selected" : ""}>${t}</option>`).join("")}</select></td>
      <td><input type="range" min="0.5" max="3" step="0.1" value="${stripScale(k)}" data-sz="${k}" style="width:120px"></td><td class="mono small" data-szv="${k}">${Math.round(stripScale(k) * 100)}%</td></tr>`).join("")}</table>
    <label class="row" style="gap:6px;margin-top:10px"><input type="checkbox" id="st-order" ${so().stripOrder !== false ? "checked" : ""}> Show the order things happen in as a small number on the box</label>
    <p class="muted small" style="margin:2px 0 0 24px">One count per scene, from the “1st:”, “2nd:” … at the start of the plot's line notes <i>and</i> “when” notes
      (a mic coming on, a line, a mic going off: 1, 2, 3). Leads for the whole scene get no number.</p>
    <label class="row" style="gap:6px;margin-top:10px"><input type="checkbox" id="st-mid" ${so().midMarks !== false ? "checked" : ""}> Mics strips: mark mics that come on / go off <i>during</i> the scene
      <span class="cs cs-gon">on</span> <span class="cs cs-goff">off</span> <span class="cs cs-gboth">both</span></label>
    <div class="row" style="margin-top:10px"><b>Leads, lines & solos strip</b><select class="inp" id="st-lcol">
      <option value="plot" ${so().leadsStripColor !== "change" ? "selected" : ""}>the plot's colors (blue lead, purple one line …)</option>
      <option value="change" ${so().leadsStripColor === "change" ? "selected" : ""}>what happens: green comes on later, red goes off later, gray stays</option></select></div>`,
    onOpen: m => $$("[data-sz]", m).forEach(x => x.oninput = () => { $(`[data-szv="${x.dataset.sz}"]`, m).textContent = Math.round(x.value * 100) + "%"; }),
    buttons: [{label: "Cancel"}, {label: "Save", primary: true, onClick: async m => {
      const p = runPrefs();
      const strips = Object.fromEntries($$("[data-sm]", m).map(x => [x.dataset.sm, x.value]));
      const stripScale = Object.fromEntries($$("[data-sz]", m).map(x => [x.dataset.sz, +x.value]));
      await savePrefs({run: Object.assign(p, {strips, stripScale, stripOrder: $("#st-order", m).checked, midMarks: $("#st-mid", m).checked,
        leadsStripColor: $("#st-lcol", m).value})});
      redraw();
    }}]});
}

// ---------- the leads / lines / solos column, simpler
// full: every line with its words (as before) · short: names + the first few words · names: just who (grouped by
// kind) · order: just who has lines, in the order they're said ("1 Cara → 2 Dev → 3 Ben"). The order comes from
// the "1st:", "2nd:" … at the start of a line's note in the plot (lines without one go at the end, unnumbered).
// Also: leave out the leads (▲) and / or the mid-scene changes (↘ ↗ ↕).
const LEAD_FORMATS = [["full", "Everything (with the words of each line)"], ["short", "Names + the first few words"],
  ["names", "Names only"], ["order", "Just the order of who has lines"]];
const leadOpts = () => {
  const p = so();
  return {fmt: p.leadsFmt || "full", leads: p.leadsLead !== false, mid: p.leadsMid !== false};
};
// -> [{kind: lead | line | solo | mid | order, text}] (plain text; the caller colors and escapes it)
function leadItems(a, s, x, nm, symbols = true, withLeads = true) {
  const o = leadOpts(), ord = lineOrder(x), out = [];
  const words = t => t.replace(/^\d+(st|nd|rd|th)\b\s*:?\s*/i, "").replace(/^["“]|["”]$/g, "");
  const cut = t => { const w = words(t).split(/\s+/); return w.length > 5 ? w.slice(0, 5).join(" ") + " …" : w.join(" "); };
  const num = i => ord[i] !== undefined ? ord[i] + " " : "";
  const sym = t => symbols ? t + " " : "";
  if (o.fmt === "order") {
    const said = x.lines.filter(l => !l.mid && (l.sym === "★" || l.sym === "♪"));
    const chans = [...new Set(said.flatMap(l => l.group ? l.idx : [l.i]))];
    chans.sort((p, q) => (ord[p] ?? 99) - (ord[q] ?? 99));
    const steps = [];                         // the same number twice (said together): one step, "2 Mae + Lena"
    for (const i of chans) {
      const last = steps[steps.length - 1];
      if (last && ord[i] !== undefined && last.n === ord[i]) last.who.push(nm(i));
      else steps.push({n: ord[i], who: [nm(i)]});
    }
    if (steps.length) out.push({kind: "order", text: steps.map(st => (st.n !== undefined ? st.n + " " : "") + st.who.join(" + ")).join(" → ")});
    if (o.mid) for (const l of x.lines.filter(l => l.mid)) out.push({kind: "mid", text: sym(l.sym) + (l.group ? l.idx.map(nm).join(", ") : nm(l.i))});
    return out;
  }
  if (withLeads && o.leads) {
    const leads = s.cells.map(([st], i) => st === "LEAD" ? i : -1).filter(i => i >= 0);
    if (o.fmt === "full") leads.forEach(i => out.push({kind: "lead", text: sym("▲") + nm(i)}));
    else if (leads.length) out.push({kind: "lead", text: sym("▲") + leads.map(nm).join(", ")});
  }
  const lines = x.lines.filter(l => o.mid || !l.mid);
  if (o.fmt === "names") {                     // one line per kind: ★ 1 Cara, 2 Dev · ♪ Eli · ↘ Fay
    const kinds = [...new Set(lines.map(l => l.sym))];
    for (const k of kinds) {
      const chans = lines.filter(l => l.sym === k).flatMap(l => l.group ? l.idx : [l.i]);
      const uniq = [...new Set(chans)].sort((p, q) => (ord[p] ?? 99) - (ord[q] ?? 99));
      out.push({kind: k === "♪" ? "solo" : MID_SYM_KIND[k] ? "mid" : "line", text: sym(k) + uniq.map(i => num(i) + nm(i)).join(", ")});
    }
    return out;
  }
  for (const l of lines) {
    const kind = l.mid ? "mid" : l.sym === "♪" ? "solo" : "line";
    const who = l.group ? l.idx.map(nm).join(", ") : num(l.i) + nm(l.i);
    out.push({kind, text: sym(l.sym) + who + (l.text && !(l.mid && o.fmt === "short") ? ": " + (o.fmt === "short" ? cut(l.text) : l.text) : ""), page: o.fmt === "full" ? l.page : ""});
  }
  return out;
}
const MID_SYM_KIND = {"↘": 1, "↗": 1, "↕": 1};
// the controls for it (⚙ in Show mode, and the run sheet's "Leads, lines & solos" column menu); read with leadFormRead
function leadFormHTML() {
  const o = leadOpts();
  return `<div class="row" style="margin-top:10px"><b>Leads, lines & solos</b><select class="inp" id="lf-fmt">${LEAD_FORMATS.map(([v, l]) =>
    `<option value="${v}" ${o.fmt === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <div class="row" style="gap:14px"><label class="row" style="gap:4px"><input type="checkbox" id="lf-lead" ${o.leads ? "checked" : ""}> leads (▲)</label>
      <label class="row" style="gap:4px"><input type="checkbox" id="lf-mid" ${o.mid ? "checked" : ""}> on / off during the scene (↘ ↗ ↕)</label>
      <span class="muted small">order = the 1st:, 2nd: … in the plot's line notes</span></div>`;
}
const leadFormRead = m => ({leadsFmt: $("#lf-fmt", m).value, leadsLead: $("#lf-lead", m).checked, leadsMid: $("#lf-mid", m).checked});

// the show's own colors (Settings › Run sheets): cell colors of each state, and the run sheet text colors
// (the strips' outlines and "going down"). Set as CSS variables; app.css makes the dark-theme shades from them.
function applyShowColors(st) {
  const r = document.documentElement.style;
  const hex = v => /^[0-9a-f]{6}$/i.test(String(v || "")) ? "#" + v : "";
  for (const [k, v] of Object.entries(st.colors || {})) { const h = hex(v); if (h) r.setProperty("--pc-" + k, h); else r.removeProperty("--pc-" + k); }
  for (const [k, v] of Object.entries(st.text || {})) { const h = hex(v); if (h) r.setProperty("--tc-" + k, h); else r.removeProperty("--tc-" + k); }
}
