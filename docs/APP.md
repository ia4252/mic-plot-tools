# The app

```bash
python3 gui.py                # or double-click "Mic Plot Tools.command" on a Mac
python3 gui.py --no-browser   # don't open a browser tab
python3 gui.py --keep-running # don't stop when the page is closed
```

The app runs on your computer only (`127.0.0.1`) and opens in your browser. It stops by itself about 8 seconds after you close its last page; reloading or switching tabs doesn't stop it. Every button runs the same scripts and writes the same files you'd use by hand, so you can mix the app, Excel and the command line.

Each show has five tabs plus **Print**, **Show mode** and **Run everything** at the top.

## Dashboard

![Dashboard](images/dashboard.png)

- **Run everything** makes the sheets and then the console scenes in one click.
- **Steps**: the mic plot, the sheets, the scene file and **what's on the board**, each with what's out of date.
  - *On the board*: tell the app which scenes you last loaded (the current scene file, or pick the `.CLF` you loaded and when). It then lists what differs, as steps to do by hand (see [Quick changes](#quick-changes)).
- **Panels** you can pick and arrange (**Arrange panels**): show notes, at a glance, problems & questions, board titles (cut at 16 characters?), the mic grid, switches, cues, cast, general notes, the last output. Click a cell or a problem to jump to it in the plot.

## Quick changes

![Quick changes](images/quick.png)

For small changes once the scenes are on the console: a mic in one scene, a sound / projection cue, the GO cue, a scene name; cut or add a scene. Each change is saved right away (with a backup and an **Undo**), and the sheets and scene file are remade.

The right side compares the new scene file with **what's on the board** and lists, scene by scene, what to do on the console by hand: which channel to turn on or off, its new label and color, then store. Changes the console doesn't care about (sound / projection cues, pages, notes) need nothing, except a scene title's `~` when it gains or loses its first QLab cue; title- and comment-only differences are in a separate optional list.

- **Cutting a scene** keeps every other scene's QL number (the PLOT INPUT gets a `ql` column), so only that one scene is affected on the console. The app offers a show note: “after 106, press GO twice”.
- **Adding a scene** uses a free number if there is one; otherwise it asks first, because every later scene would move.
- **Not now: note it** turns a step you don't have time for into a show note.
- **Done on the board** records that the console now matches.

Command line: `python3 quick.py "shows/My Show"` (see `--snapshot`, `--snapshot-file`, `--against`).

## Mic plot

![Mic plot editor](images/plot.png)

The PLOT INPUT as a spreadsheet. Click a cell, then:

| Key | Does |
|---|---|
| `O` `L` `I` `F` `S` `X` | on, lead, one line, on stage off, switch, offstage |
| `-` `+` `!` `?` | changes during the scene: on→off, off→on, on→off→on…, off→on→off… |
| `Delete` | clear |
| `Enter` | type in the cell (`Shift+Enter` for a new line) |
| arrows, `Tab`, `Shift`+arrows, drag | move and select |
| `⌘C` `⌘V` | copy / paste, to and from Excel too |
| `⌘D` `⌘Z` `⌘S` | fill down, undo, save |

The side panel edits a mic cell's name, role, switch from / to and notes (solo, one line, when, early shows, question). **+ Scenes from a list** adds many scenes from a pasted list; **Cast** keeps who's on which channel so names fill themselves in; **Columns** adds channels and optional columns.

The app won't save over a PLOT INPUT that Excel has open or that changed since you opened it, and keeps the last 30 versions in `backups/`.

## Settings

![Settings](images/settings.png)

Every setting from `default_settings.py` as a form, with previews where they help: board titles at 16 characters, board label colors, which channels have a receiver, the QL range. Saving writes only what differs from the defaults to the show's `show_settings.py`. Details of each setting: [SETTINGS.md](SETTINGS.md).

## Board & files

![Board & files](images/files.png)

- How to make the console scenes: **scenes only** (load them in QL Editor) or **written into a copy of your show file**.
- Your console's show file (saved from QL Editor): new scenes copy its settings.
- **Start from a color-coded plot**: draft the PLOT INPUT from it.
- **Sound / projection cue sheet**: import your cue list; each cue goes in its scene by page, and you check and move them before anything is written. Format: [PLOT_INPUT.md](PLOT_INPUT.md#importing-a-sound--projection-cue-sheet).
- Backups of the PLOT INPUT, and every output file.

## Show mode

![Show mode](images/showmode.png)

Full screen, dark, for running the show. The switch at the top picks the view:

- **Scene**: the current scene, big: QL number, GO cue, mics up / down, every channel, who's on, switches, lines in the order they're said, show notes, and the next scenes. `←` `→` or space to move, type a QL number and `Enter` to jump, `F` for full screen, ⚙ to choose what's shown.
- **Run sheet**: the SHOW sheet's run sheet, live (below).
- **Cast**, **Characters**, **Mics by channel**, **Switches**, **Cues**, **Mic grid**, **Receivers**, **Show notes**, **Key**: the rest of the SHOW sheet, each with a search box.

Scene and Run sheet share where you are.

### Run sheet

![Run sheet](images/runsheet.png)

Buttons change the format instantly: Changes / On now, the short form (“ALL ON except …”), Ch numbers, symbols, colors, stripes, act bars, show notes on every scene. Drag a column's right edge to resize it, click its name for its font size, pick row spacing and zoom. None of this touches a file until **Save to spreadsheet**, which writes the format, widths, font sizes and zoom into the show's settings and remakes the SHOW sheet.

## Print

![Print](images/characters.png)

Pick the sheets, paper orientation and text size, then **Print…** (or save as PDF from the print dialog). Cast list, characters, mics by channel, run sheet, switches, cues, scene list, mic grid, receivers, key, show notes, notes & questions. Turn on *Background graphics* in the print dialog if the colors are missing.

## New show

![New show](images/newshow.png)

Name, board channels (and which mic pack is on which channel), the first QL scene number; then a scene list and cast you type or paste, a color-coded plot to draft from, or a blank sheet; and optionally a cue sheet.

## Show notes

Things you can't fix in time, to remember or work around while running: “106 is cut but still on the board: press GO twice”, “the mic labeled Cara is Dev until 112”, “spare pack on ch5 tonight”. Each has a QL range, an optional channel and a kind (board workaround, mic / label, reminder, cue, fix later). They show in red on the run sheets, on their own tab, in Show mode (also in *coming up*), on the dashboard and in print. Add them on the dashboard, in Quick changes, or on the PLOT INPUT's **Show notes** tab.
