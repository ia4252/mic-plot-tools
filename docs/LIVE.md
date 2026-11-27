# MIDI & OSC

The app can follow the show from other gear (QLab, the console, a second computer) and drive other gear from Show mode, over **OSC** and **MIDI**, in both directions, with several inputs and outputs at once. Nothing runs until you set it up: sidebar › **Live › MIDI & OSC**.

- **OSC** works out of the box (UDP).
- **MIDI** needs two extra Python packages, once: `pip3 install mido python-rtmidi`. Without them, the MIDI parts are greyed out and everything else still works.

The settings are kept in `connections.json` in the tools folder (not shared in git: it's your rig's addresses).

## Connections

| Kind | What it is | Example |
|---|---|---|
| **OSC in** | the app listens on a UDP port | QLab OSC cues sending to this Mac on port 53100 |
| **OSC out** | the app sends to host:port | QLab on `127.0.0.1:53000`; another Mac on `192.168.1.20:53000` |
| **MIDI in** | a MIDI input, or the app's own virtual port **Mic Plot Tools** (other apps on this Mac can send to it) | the console's MIDI out through an interface |
| **MIDI out** | a MIDI output, or the app's own virtual port | QLab's MIDI input; the console |

Each has a name, an on/off switch and a live status. Save applies them right away.

## When a message comes in

Each incoming rule: **from** (one input or any) · **message** (an OSC address, `*` and `?` as wildcards; or a MIDI program change / note / control change / MSC) · **number from** (an OSC argument or the number in the address; the MIDI number or value) · **+ offset** · **then**: go to a QL scene, go to the nth scene, next, previous, or just log it.

**Learn from the next message** fills in a rule from whatever arrives next: press it, fire something from QLab or the console, then check the rule and Save.

## Send when

Each outgoing rule: **when** (Show mode moves to a scene, next / GO, previous) · **send to** (an output) · **message**. Messages can use the scene's details:

| | |
|---|---|
| `{ql}` | QL scene number |
| `{index}` | the nth scene of the show |
| `{sq}` / `{pq}` | the scene's first sound / projection cue number |
| `{page}` `{title}` `{cue}` | page, scene name, GO cue |

Numbers can be offset: `{ql}-200`. OSC arguments are separated by spaces (`{ql} "text"`); MIDI can send a program change, note, control change or **MSC GO** (MIDI Show Control).

A move that came **in** from a message isn't sent straight back out, so two-way setups don't loop. Tick **Echo** on a rule if you do want it.

## In Show mode

**📡 Follow**: move when an incoming rule says so. **📤 Send**: send the outgoing rules when you move (arrow keys, space, clicking a scene). Both are in Show mode's top bar and the run sheet's toolbar, and are remembered.

## Monitor and test

The Connections page shows every message in and out as it happens (with where it came from), and **Send one by hand** sends a single OSC or MIDI message to any output, to check the wiring.

## Recipes

**QLab follows Show mode.** OSC out `QLab` → `127.0.0.1:53000`. Rule: when Show mode moves to a scene, send `/cue/{sq}/start` to QLab (fires the scene's first sound cue), or `/go` on next / GO.

**Show mode follows QLab.** OSC in `From QLab` on port 53100. In QLab, a Network cue (OSC) to this Mac's port 53100 with `/micplot/scene 205`. Rule: from `From QLab`, address `/micplot/scene`, number from 1st argument, go to QL scene.

**Show mode follows the console.** Set the console to send program changes when scenes are recalled (its MIDI setup), MIDI in `Board` on that interface. Rule: program change, number from program, offset to match your console's program table (e.g. program 0 = scene 1: offset 1), go to QL scene.

**Driving the console** (program change out to recall scenes) is possible but **changes the board**: the app marks such rules with a warning. Test with the console offline first.

## For developers

`live.py` holds it all: OSC 1.0 encoding/decoding (no libraries), the connections (a thread per OSC input; mido callbacks for MIDI), the rules, a message log, and a queue per open page. `gui.py` exposes `/api/live/state`, `live_save`, `live_event`, `live_test`, `live_learn`, and `/api/live/stream` (server-sent events) for the pages.
