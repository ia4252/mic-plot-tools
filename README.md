# Mic Plot Tools

**Turn a theatre mic plot into run sheets and Yamaha QL scenes, and run the show from a browser.**

You write the mic plot once, as a plain spreadsheet (or draft it from the color-coded plot you already have). From it you get:

- a **SHOW sheet** to run the show from: run sheets (what goes up and down on each cue), a colored mic grid, cast & mics, characters, receivers, mic switches, cues and notes;
- **scenes for a Yamaha QL / CL console** (a `.CLF` file for QL Editor), one per scene, with every mic's on/off, label and color set, and Focus so recalling a scene only touches the mic channels;
- a local **web app** to edit the plot, change settings with forms, run everything in one click, and follow the show in a full-screen **Show mode**.

Nothing is guessed: the same input always gives the same output.

![Mic Plot Tools: run sheet, Show mode and script follow](docs/images/showcase/00-cover.png)

![The dashboard](docs/images/dashboard.png)

> **Not affiliated with Yamaha.** The `.CLF` format isn't published; the layout used here was worked out from QL Editor files (see [Credits](#credits)). Always open the result in QL Editor and spot-check it before a show.

## What it does

| | |
|---|---|
| ![Show mode](docs/images/showmode.png) | **Show mode**: one scene at a time, for running the show: QL number, GO cue (sound / projection cues highlighted), mics up / down, every channel's state, lines in the order they're said, show notes, and what's coming up. Switch to the live **run sheet** or any other sheet (cast, characters, switches, cues, receivers…). |
| ![Run sheet](docs/images/runsheet.png) | **Live run sheet**: change the format instantly (“ALL ON except …” or full lists, changes vs. on-now, colors, symbols), drag column widths, set font sizes per column. Nothing changes in your files until you press **Save to spreadsheet**. |
| ![Channel strips](docs/images/runsheet-strips.png) | **Channel strips**: show mics up / down, switches and who has lines as a strip of every channel in the plot's colors, per column and at any size; dashed boxes come on or go off *during* the scene, small numbers give the order things happen. Also in Show mode and on paper. |
| ![Script follow](docs/images/script-follow.png) | **Script follow** (optional, off by default): on-device speech recognition follows the actors through the script, shows when each GO is due and how late it was taken, and only if you choose, moves Show mode. Document, rolling-lines or karaoke view. |
| ![Mic plot editor](docs/images/plot.png) | **Mic plot editor**: a spreadsheet in the browser. Click a mic cell and press `O` on, `L` lead, `I` one line, `F` on stage off, `S` switch, `-` / `+` for mid-scene changes. Copy / paste to and from Excel, undo, fill down. |
| ![Quick changes](docs/images/quick.png) | **Quick changes before a show**: change a mic, a cue, cut or add a scene; the app lists exactly what to do **on the console by hand** (recall, change, store) compared with what's on the board, so you don't have to load a new file. |
| ![Settings](docs/images/settings.png) | **Settings as forms**, with previews: board titles at 16 characters, board colors and labels, receivers, run sheet layout. |
| ![Print](docs/images/characters.png) | **Print or save as PDF**: cast list, characters, mics by channel, run sheet, switches, cues, mic grid, show notes… |

Also: **MIDI & OSC** in and out (follow the show from QLab or the console, drive QLab from Show mode; several sources at once), import a **sound / projection cue sheet** (each cue goes in its scene by page, with a review first), **show notes** for things you can't fix in time (shown in red everywhere you look), **script follow** (optional, off by default: follows the script from the vocal feed, says when each GO is due and if you're late), a **new-show wizard**, backups of every save, and everything also works **from the command line** without the app.

### Gallery

The screenshots use a made-up show.

| | |
|---|---|
| ![Channel strips](docs/images/showcase/01-runsheet.png) | ![Show mode](docs/images/showcase/02-showmode.png) |
| ![Script follow](docs/images/showcase/03-script-follow.png) | ![Karaoke view](docs/images/showcase/04-karaoke.png) |
| ![Recognizers](docs/images/showcase/05-recognizers.png) | ![Print](docs/images/showcase/06-print.png) |

## Requirements

- **Python 3.9 or newer** and the `openpyxl` library: `pip3 install openpyxl`
- A web browser (for the app).
- Excel, Numbers or LibreOffice to open the spreadsheets (optional: the app shows everything too).
- QL Editor (free from Yamaha) to load the scenes onto the console.

It's made and tested on macOS: the double-click launcher (`Mic Plot Tools.command`) and the app's "Open in Excel" / "Show in Finder" buttons are Mac-only. The scripts and the rest of the app are plain Python and should work elsewhere too.

## Quick start

```bash
git clone <this repository>
cd mic-plot-tools
pip3 install openpyxl
python3 gui.py                    # or double-click "Mic Plot Tools.command" on a Mac
```
The app opens in your browser. Open the **Example Show** to see a finished one, or press **+ New show**.

The app stops by itself when you close its page. Your shows live in `shows/<Show name>/` (that folder is yours: it's ignored by git).

### Without the app

```bash
python3 new_show.py "My Show" --channels 1-16                       # make shows/My Show/ with a blank PLOT INPUT
python3 make_sheets.py "shows/My Show/My Show - PLOT INPUT.xlsx"    # SHOW sheet + SCRIPT INPUT
python3 mic_plot_to_clf.py build "shows/My Show/My Show Mic Plot - SCRIPT INPUT.xlsx" --out "shows/My Show/output/My Show scenes.CLF"
```
To see every step from start to finish: `python3 examples/build_example.py`.

## How it works

```
 (optional) colored mic plot ──plot_to_input.py──▶ PLOT INPUT.xlsx  ◀── cues_import.py ── (optional) cue sheet
                                                         │  + show_settings.py (what's different for this show)
                                                   make_sheets.py
                                                         ├─▶ <name> - SHOW.xlsx          run the show from this
                                                         └─▶ <name> - SCRIPT INPUT.xlsx  board mapping and settings
                                                                        │
                                                               mic_plot_to_clf.py  (+ your console's show file, optional)
                                                                        └─▶ scenes .CLF ──▶ QL Editor ──▶ console
```

The **PLOT INPUT** is the one file you own: one row per scene, one column per board channel, and plain text in each mic cell:
```
LEAD Ana (Queen) | solo: first verse
OFF Ben (Jester)
SWITCH Eli > Gus
ON-OFF Cara (Maid) | when: off after the chorus
```

## Documentation

| Guide | What's in it |
|---|---|
| [docs/APP.md](docs/APP.md) | The app, screen by screen (with screenshots). |
| [docs/PLOT_INPUT.md](docs/PLOT_INPUT.md) | The PLOT INPUT sheet: columns, mic cell format, cues, show notes, drafting from a colored plot, importing a cue sheet. |
| [docs/SETTINGS.md](docs/SETTINGS.md) | Every setting, with its default. |
| [docs/SHOW_SHEET.md](docs/SHOW_SHEET.md) | Every tab of the SHOW sheet, symbols and colors. |
| [docs/BOARD.md](docs/BOARD.md) | Building console scenes: the SCRIPT INPUT, merge modes, Focus, loading into the console. |
| [docs/LIVE.md](docs/LIVE.md) | MIDI & OSC: connections, rules, recipes for QLab and the console. |
| [docs/FOLLOW.md](docs/FOLLOW.md) | Script follow (optional, off by default): follow the script from live audio, verify GO timing. |
| [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) | The code, for fixing or extending it. |

## Folder layout

| Path | What it is |
|---|---|
| `make_sheets.py`, `mic_plot_to_clf.py`, `plot_to_input.py`, `new_show.py`, `cues_import.py`, `quick.py` | The command-line scripts. |
| `gui.py`, `app/`, `Mic Plot Tools.command` | The app (optional) and a double-click launcher. |
| `plot_io.py`, `settings_io.py`, `live.py` | Helpers the app uses (`live.py`: MIDI & OSC). |
| `follow/` | Script follow (optional): recognizers, place tracking, cue timing. |
| `default_settings.py` | Every setting with its default. Change settings per show, in `shows/<Show>/show_settings.py`. |
| `examples/Example Show/` | A small made-up show: an example of every file you provide and every file you get. |
| `templates/` | Blank QL5 files the scripts need. |
| `tests/` | Files from working out the `.CLF` format. |
| `shows/` | Your shows (not in the repository). |

## Safety

- Nothing here talks to the console. You load the scenes through QL Editor yourself.
- Only scenes in your show's range are ever written; Focus limits what each scene recalls to the mic channels' on/off and name.
- Every save of a PLOT INPUT keeps a backup of the old one.

## Credits

The `.CLF` layout comes from the open-source **OpenMixTools** project (Christian Guessmer), checked against files written by QL Editor 5.8.1. Yamaha, QL, CL and QL Editor are trademarks of Yamaha Corporation; this project isn't affiliated with or endorsed by Yamaha.
