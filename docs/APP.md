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

**Quick changes or Mic plot?** Both edit the same PLOT INPUT and can be used any time. Quick changes saves each change right away (with Undo), remakes the sheets and scene file, and lists what to do on the board by hand; the Mic plot tab is for editing lots at once, saving when you're done. Show mode's **✎ Cue / note** changes the current scene's cues and notes the same way as Quick changes.

For small changes once the scenes are on the console: a mic in one scene, a sound / projection cue, the GO cue, a scene name; cut or add a scene. Each change is saved right away (with a backup and an **Undo**), and the sheets and scene file are remade.

The right side compares the new scene file with **what's on the board** and lists, scene by scene, what to do on the console by hand: which channel to turn on or off, its new label and color, then store. Changes the console doesn't care about (sound / projection cues, pages, notes) need nothing, except a scene title's `~` when it gains or loses its first QLab cue; title- and comment-only differences are in a separate optional list.

- **Cutting a scene** keeps every other scene's QL number (the PLOT INPUT gets a `ql` column), so only that one scene is affected on the console. The app offers a show note: “after 106, press GO twice”.
- **Adding a scene** uses a free number if there is one; otherwise it asks first, because every later scene would move.
- **Not now: note it** turns a step you don't have time for into a show note.
- **✓ Done on the board** on a scene's steps: you did that one by hand. The app counts that scene as on the board (undo: *Not done after all*). **I loaded the current scene file** is for when you loaded the whole file.
- The app never assumes the board changed: only what you tell it. The dashboard's **On the board** says what you loaded and when, which scenes you changed by hand since, and what's still not on the board. Cues, pages and notes are only in the sheets.

### Scene file history

Every scene file the app makes (and every file you say you loaded) is kept, compressed to about 0.4 MB, in the show's `output/scene history/`, with when it was made and what changed since the one before. Dashboard › On the board › **History…**: preview one (what differs from the board and from the current file), say **this is on the board**, pin it (📌, kept forever), add a note, or save a copy back out as a `.CLF`. The last 25 are kept, plus pinned ones and any that were on the board.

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
- **Cast**, **Characters**, **Mics by channel**, **Switches**, **Cues**, **Mic grid**, **Receivers**, **Show notes**, **Key**: the rest of the SHOW sheet, each with a search box. Click a column name for its font size and width, to move it left or right, or to hide it (or drag its right edge); **Columns** shows, hides and orders them all; Tight / Normal / Roomy sets the row spacing; A− / A+ sizes everything.

Scene and Run sheet share where you are.

**⚙ in Show mode and the run sheet:** scrolling (off, only when it leaves the screen, middle, near the top with 2 above, top), highlight colors for the current / next / previous scene and for QLab cues, names (actor, character or both), **▦ Strips**: each of mics up, mics down, mics on, mics off, mic switches and leads / lines can be names, a **channel strip** (every channel as a small box in the plot's colors: green on, blue lead, purple one line, yellow on stage off, red going down or switching), the strip with the names under it, or (mics columns) a strip only where it would say "ALL …"; each strip has its own size, and the order things happen in can show as a small number on the box (one count per scene from the “1st:”, “2nd:” … at the start of line notes *and* “when” notes; a lead for the whole scene gets none). On the mics strips, mics that come on / go off *during* the scene get a dashed green / red outline (or a light green / red box); on the On now strip a green bar on top means it just came up at this GO. The leads strip can use the plot's colors or what happens (green comes on later, red goes off later, gray stays) (also in *coming up*, each run sheet column's menu, and the printed run sheet's ⚙), how the **leads, lines & solos** column is written (everything; names + the first few words; names only; or just the order of who has lines, "1 Nora → 2 Mae + Lena → 3 Owen", from the 1st: / 2nd: … in the plot's line notes; with or without the leads and the on / off-during-the-scene changes; also in that run sheet column's menu, Show mode and print), how mics changing together are written (list, ALL OFF except …, or both), where a QLab cue's "taken on" text goes (after it, below it, hidden), and whether long run-sheet cells are cut with **▾ more** (double-click anywhere in the cell to open or close it too).

**Sizes in the Scene view:** hover over any box (GO cue, mics up, mics down, all channels, on now, lines, notes, coming up, the QL number and title, the scene list) and use its own **A− / A+**. ⚙ lists every part with a slider, and **Reset sizes**. Everything is remembered.

![Show mode with channel strips](images/showmode-strips.png)

### Run sheet

![Run sheet](images/runsheet.png)

With **▦ Strips** on (each column can be names, a strip, or both):

![Run sheet with channel strips](images/runsheet-strips.png)

Buttons change the format instantly: Changes / On now, the short form (“ALL ON except …”), Ch numbers, symbols, colors, stripes, act bars, show notes on every scene. Drag a column's right edge to resize it, click its name for its font size or to move it left / right, **Columns** to show, hide and order them, pick row spacing and zoom. None of this touches a file until **Save to spreadsheet**, which writes the format, widths, font sizes and zoom into the show's settings and remakes the SHOW sheet.

## Print

![Print](images/characters.png)

Tick the sheets you want and put them in order (↑ ↓). Each sheet's ⚙ sets its own text size, which columns to print, and whether it starts on a new page (or runs on after the one before). **Fill: 1 page / 2 pages** makes the text as big as fits (the title line stays normal size), and **Side by side: 2 / 3 parts** splits a long table into columns across the page (first rows on the left), each with its headings: together they make a short list fill the page, or a long one fit on a single page; the cast list also has its order, the cue list its cue types. For all sheets: text size, page breaks, portrait / landscape, margins, the title line, tick boxes. Then **Print…** (or save as PDF from the print dialog). Everything is remembered; **Reset print settings** goes back to the defaults.

Sheets: cast list, characters, mics by channel, run sheet, switches, cues, scene list, mic grid, receivers, key, show notes, notes & questions. Turn on *Background graphics* in the print dialog if the colors are missing.

## New show

![New show](images/newshow.png)

Name, board channels (and which mic pack is on which channel), the first QL scene number; then a scene list and cast you type or paste, a color-coded plot to draft from, or a blank sheet; and optionally a cue sheet.

## Show notes

Things you can't fix in time, to remember or work around while running: “106 is cut but still on the board: press GO twice”, “the mic labeled Cara is Dev until 112”, “spare pack on ch5 tonight”. Each has a QL range, an optional channel and a kind (board workaround, mic / label, reminder, cue, fix later). They show in red on the run sheets, on their own tab, in Show mode (also in *coming up*), on the dashboard and in print. Add them on the dashboard, in Quick changes, or on the PLOT INPUT's **Show notes** tab.

## MIDI & OSC

Sidebar › **Live › MIDI & OSC**: connections (OSC / MIDI, in and out, several at once), rules for incoming messages (go to a scene, next, previous) and for what to send when Show mode moves, a live monitor, and a test sender. In Show mode and the run sheet, **📡 Follow** and **📤 Send** switch them on. Full guide: [LIVE.md](LIVE.md).

## Script follow

Optional and off by default (sidebar › **Live › Script follow**). Follows the script from the vocal feed: highlights where the actors are (a **📜 Script** view in Show mode: document, rolling lines or karaoke), tells you when each GO is due and whether you're late, and only if you choose, moves Show mode or sends. Switched off, none of it loads. Full guide: [FOLLOW.md](FOLLOW.md).
