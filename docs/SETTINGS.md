# Settings

There are two places for settings:

| Where | What it's for |
|---|---|
| `default_settings.py` (scripts folder) | Every setting and its default. Shared by all shows. **Don't edit it for one show.** |
| `show_settings.py` (in the show's folder, next to its PLOT INPUT) | Only what's different for this show. Anything not set here uses the default. |

`make_sheets.py` picks up `show_settings.py` automatically. To use a different file, pass `--settings FILE`. It prints which settings file it used.

A show settings file is plain Python. Things to know:
- **Changing part of a default:** the defaults are already loaded, so you can change just one piece. For example, `LAYOUT["grid"]["zoom"] = 100`, or `TITLE_SHORTEN = TITLE_SHORTEN + [(r"^Reprise: ", "Rep ")]`.
- **Typos:** a misspelled setting name (e.g. `FIRST_SCEN`) stops the run with an error, so a typo can't be silently ignored.
- **Colors:** 6-digit hex, `RRGGBB`, without `#`.
- **Board text:** anything sent to the board must be plain keyboard characters.

Example: `examples/Example Show/show_settings.py`.

The board-side settings (merge modes, Focus…) are on the SCRIPT INPUT sheet's Settings tab instead. See [BOARD.md](BOARD.md).

## Files and numbering
| Setting | Default | Meaning |
|---|---|---|
| `OUTPUT_NAME` | `"Mic Plot"` | Output files are `<OUTPUT_NAME> - SHOW.xlsx` and `<OUTPUT_NAME> - SCRIPT INPUT.xlsx`. `--name` overrides it for one run. |
| `FIRST_SCENE` | `100` | QL scene number of the first scene. Scenes are numbered in order from it. Only that range is ever written to the board. |
| `TEMPLATE_FILE` | `""` | Show file new scenes are copied from, relative to the show folder (e.g. `"board files/board.CLF"`). `""` = the blank QL5 file in `templates/` (factory-default settings). Use your own board's file so anything a scene doesn't recall is your real settings. |
| `TEMPLATE_SCENE` | `"current"` | Which part of that file: `"current"` = its saved board state, or a stored scene number. |

## Scene titles
| Setting | Meaning |
|---|---|
| `TITLE_SHORTEN` | List of `(regex, replacement)`, applied in order, before the title is cut to the board's 16 characters. Default: `Scene after ` → `Aft `, `Dialogue after ` → `Dlg `, `Line before ` → `Bef `, ` Ensemble` → ` Ens`, `12. ` → `12 `. |
| `TITLE_MARKS` | Symbols in front of the scene name on every tab and on the board (see below). |
| `SHARED_NOTE` | The note shown in a scene with `shared = Y`. |

`TITLE_MARKS` entries are `(when, sheet symbol, board symbol, meaning)`:
- **when** is one of:
  - a cue type (`SQ`, `PQ`, `LQ`, `FADE`, `BAND`);
  - `shared` (shared = Y);
  - `switch` (a mic switch happens in the scene);
  - `early` (a scene with an `early shows:` note).
- **board symbol:**
  - must be plain characters;
  - `""` puts nothing on the board;
  - counts toward the 16 characters;
  - the same board symbol twice is only written once.
- **order:** the order of the list is the order the symbols appear in.

Default: ♬ / `~` for sound, ▣ / `~` for projection, ◆ (sheets only) for shared.
```python
TITLE_MARKS = TITLE_MARKS + [("switch", "⇄", "", "mic switch in this scene")]
```

## What each state looks like on the board
`BOARD_KEY` holds one row per state: `(state, label, color, mic, meaning)`.
- **Label:** `Name` is replaced by the person's name. The board shows 8 characters.
- **Color:** Blue, Orange, Yellow, Purple, Cyan, Magenta, Red, Green or Off.
- **Mic:** on or off.

It becomes the default Mapping tab of the SCRIPT INPUT and the board key in the SHOW sheet.

| State | Label | Color | Mic |
|---|---|---|---|
| LEAD | `^Name` | Blue | on |
| LINE | `*Name` | Purple | on |
| ON | `Name` | Green | on |
| OFF | `Name` | Yellow | off |
| SWITCH | `>Name` (who gets it next) | Magenta | off |
| OUT | `Name` | Off | off |

## Mics and receivers
| Setting | Default | Meaning |
|---|---|---|
| `RECEIVERS` | `[]` | Where each transmitter comes in. Transmitter number = board channel. Each entry is `(channels, receiver, slot names in the same order, signal)`. Empty = no Receivers tab and no Receiver column. |
| `OTHER_CHANNELS` | `{}` | Channels with a receiver but no plot column, e.g. `{16: "GOD mic"}`. Shown on the Receivers tab. |
| `CAST_LAYOUT` | `"by actor"` | Cast & Mics tab. `"by actor"`: one block per actor, with their mics in show order (packs that change hands stand out). `"by mic"`: one row per pack. |

```python
RECEIVERS = [((1, 2, 3, 4), "Rack ULXD4Q", ["mic 1", "mic 2", "mic 3", "mic 4"], "Dante"),
             ((13, 14, 15, 16), "QLXD4", ["top left", "top right", "bottom left", "bottom right"], "Analog")]
```

## Run sheets
| Setting | Default | Meaning |
|---|---|---|
| `RUN_SHEETS` | `["changes", "on now"]` | Which run sheet tabs to make. `"changes"` = Mics UP / Mics DOWN. `"on now"` = every mic that's on, plus who's onstage with the mic off. |
| `EXCEPT_LISTS` | both `True` | Short form, set separately for each run sheet. When it's shorter, a list is written the other way round, e.g. "ALL ON except Ch9 Sam". |
| `TEXT_COLOR` | | Name colors: ON green, LEAD blue, LINE purple, SWITCH magenta, DOWN red… Also the outlines of the app's channel strips. |
| `PLOT_COLORS` | | Cell color of each state (ON, LEAD, LINE, OFF, SWITCH; on / off during a scene uses LINE's), RRGGBB. Used by the SHOW sheet, the PLOT INPUT and the app (mic grid, Show mode, channel strips, print); dark themes use a darker shade of it. |

## Cues
| Setting | Default | Meaning |
|---|---|---|
| `CUE_TYPES` | SQ, LQ, PQ, FADE, BAND | `(type, meaning, text color)`. A cue line starting with the type is that type. It can also have its own PLOT INPUT column named after it in lower case. |
| `OFF_BOARD_CUES` | `{"SQ", "PQ"}` | Types never put in the board's scene comment. |
| `QLAB_CUES` | `{"SQ", "PQ"}` | Types run from QLab. Their GO cue cell gets `QLAB_FILL`. |
| `QLAB_FILL` | light orange | Fill color for those cells. |

## Screen layout
| Setting | Default | Meaning |
|---|---|---|
| `SCREEN_WIDTH` | `1450` | Width of the sheet area at full screen, in pixels at 100%. The default suits a 14" MacBook Pro. A tab whose columns don't fit at its zoom is zoomed out until they do; this matters most for a Mic Grid with many channels. |
| `LAYOUT` | | Per tab: `zoom` %, then each column as `(width in characters at 11 pt, font size)`. Tabs: `changes`, `on now`, `grid`, `cast`, `receivers`, `legend`, `switches`, `assignments`. |

Column widths you drag by hand in Excel are lost on the next run, so change them in `LAYOUT` instead:
```python
LAYOUT["changes"]["cols"]["scene"] = (26, 16)     # wider, bigger song names on the Run Sheet
LAYOUT["grid"]["zoom"] = 100
```

## Settings on the colored-plot reader
These are at the top of `plot_to_input.py`, not in the show settings, because they describe the colored plot itself:

| Setting | Meaning |
|---|---|
| `STATE_COLORS` | The fill colors used for ON / OFF / SWITCH. |
| `ONE_LINE`, `SOLO`, `LATER_SHOW_WORDS` | How comments are recognized as one-liners, solos and early-show notes. |
