# The SHOW sheet

`make_sheets.py` writes `<OUTPUT_NAME> - SHOW.xlsx` next to the PLOT INPUT. Example: `examples/Example Show/Example - SHOW.xlsx`.

## Tabs
| Tab | What's on it |
|---|---|
| **Run Sheet** | One row per scene, showing what changes on this cue. Columns: QL number, page, scene, **GO cue** (with its sound/projection cues), **Mics UP**, **Mics DOWN**, **mic switches** (from → to), **leads, lines & solos**, notes. |
| **Run Sheet (on now)** | The same rows, showing the whole state instead: **Mics ON** (↑ = just came up) and **Mics OFF onstage** (↓ red = just went down). |
| **Mic Grid** | The color overview, one short name per cell. Hover a cell to see the role and the original comments. |
| **Cast & Mics** | Actor, character, mic number, and the board channel when it isn't the mic number (red). When each pack is worn. Receiver. An actor who changes packs is shaded pink, with their mics in order. |
| **Receivers** | One row per transmitter (= board channel): receiver, slot, signal (analog shaded), and everyone who wears it, in order. Only made if `RECEIVERS` is set. |
| **Legend & Notes** | Color key, symbols, board labels, General Notes, and Questions (every note with a `?`). |
| **Mic Switches** | Every switch: scene, channel, from → to. |
| **Mic Assignments** | Who has each pack across the show. |

Pick which run sheets you get with `RUN_SHEETS`. Turn the short form ("ALL ON except …") on or off for each one with `EXCEPT_LISTS`.

## Symbols and colors
| Mark | Means |
|---|---|
| ▲ blue | lead / main singer (LEAD) |
| ★ purple | one line only (LINE) |
| ♪ | has a solo |
| → magenta | mic switch to that person |
| † purple border | different after the early shows: re-store that scene by hand |
| ↑ / ↓ red | just came up / just went down (on-now sheet) |
| ♬ ▣ ◆ before a name | has a sound cue / has a projection cue / shared number (`TITLE_MARKS`) |
| orange GO cue cell | has a QLab cue (`QLAB_CUES`) |
| cue text colors | by cue type (`CUE_TYPES`) |

Mic Grid fills:
- green = on;
- blue = lead;
- purple = one line;
- yellow = onstage with mic off;
- pink = switch;
- white = offstage.

Fills are only on the sheets. On the board, colors come from `BOARD_KEY`.

## Your own notes are kept
You can write in the SHOW sheet. When it's made again:
- **Columns you add** (e.g. "My notes" next to the Run Sheet) are kept. Each note stays on the same scene, even if scenes are renumbered.
- **Tabs you add** are kept.
- **Text typed into the script's own cells** is not kept. Each change is listed when it runs, so you can move it into the PLOT INPUT, which is where changes belong.

`--keep-from FILE` keeps notes from another copy (e.g. a copy you edited somewhere else). `--no-keep` starts clean.

The hidden `_made` tab records what the script wrote, so the next run can tell your additions apart from its own. Don't delete it.

If Excel has the SHOW sheet open while it's being made, close the file and open it again to see the new version.
