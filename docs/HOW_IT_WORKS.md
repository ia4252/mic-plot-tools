# How it works (for fixing or extending the scripts)

## Data flow
1. **`plot_to_input.py`** (optional) reads a color-coded plot and writes a PLOT INPUT. It works out:
   - each cell's state, from the nearest fill color plus bold;
   - each comment's kind, from how it starts.

   `write_plot_input()` writes the sheet; `new_show.py` uses it to make a blank one.
2. **`make_sheets.py`** reads the PLOT INPUT (`read_input`), then:
   1. loads settings: `default_settings.py`, then the show's `show_settings.py` (`load_settings`), run with the defaults already set;
   2. resolves who holds each pack in each scene, and each switch's from → to;
   3. numbers the scenes from `FIRST_SCENE`, works out cue types and title marks, and builds the board titles;
   4. works out each scene's changes (up/down, on now, switches, leads, notes);
   5. writes the SHOW workbook tabs;
   6. carries your own columns and tabs over from the previous SHOW sheet (`carry_over`);
   7. writes the SCRIPT INPUT.
3. **`mic_plot_to_clf.py build`** reads the SCRIPT INPUT and works out each scene + channel's mic, label, color and icon (Override → Mapping → People / Channels). It then:
   1. copies new scenes from the template file;
   2. writes those values, the title, the comment and Focus;
   3. compares against the base file under the modes;
   4. fixes the checksums and file index;
   5. writes the .CLF and the conflicts CSV.

The app (`gui.py`) runs those same scripts as subprocesses. It also uses two helper modules in-process:
- **`plot_io.py`** reads the Plot / Notes / Cast tabs into a plain grid and writes them back (backup first; refuses if Excel has the file open or it changed since it was read). `analyze()` runs `read_input` + `resolve` from make_sheets.py (the same code the sheets use) for the dashboard and show mode.
- **`settings_io.py`** runs a `show_settings.py` with the defaults set (like `load_settings`), converts values to and from JSON, and writes back only the settings that differ from the defaults, after checking the new file reads back to the same values.

- **`quick.py`** (also a command-line script) makes one small PLOT INPUT change at a time for the Quick changes tab, logs it with its backup (for undo), and compares the new scene file with the board snapshot (`compare`, using mic_plot_to_clf.py's readers) to write the by-hand board steps (`board_steps`).

Scene numbers: `resolve()` uses the `ql` column when a row has one, else the previous number + 1. The SCRIPT INPUT's scene column holds those numbers, and `mic_plot_to_clf.py build` keeps their gaps (a cut scene's slot is left empty).

The page is plain HTML / JavaScript in `app/`: `app.js` (navigation, dashboard, files, new-show wizard, docs), `editor.js` (the plot grid; its mic-cell parsing mirrors `parse_cell`), `settings.js` (the forms), `run.js` (show mode), `quick.js` (Quick changes), `print.js` (the print view; printing uses the `@media print` rules in `app.css`).

Every step gives the same output for the same input. The test for a change that shouldn't affect the output: rebuild a real show (and `python3 examples/build_example.py`) and check the .CLF is byte-identical to the old one (`python3 mic_plot_to_clf.py diff OLD.CLF NEW.CLF`).

## Excel details that matter
- **Text storage:** openpyxl saves text as "inline strings", and Excel repairs those, dropping rich-text formatting. `fix_rich_text()` rewrites the saved file:
  - all text moves into `xl/sharedStrings.xml`;
  - run properties are put in the order Excel expects (`RPR_ORDER`).

  Every workbook is passed through it after saving.
- **No empty text:** Excel also rejects empty text cells and empty formatting runs. `clean()` and `rich()` never write them.
- **The `_made` tab:** this hidden tab stores what the script wrote, cell by cell. On the next run:
  - anything else (your columns and tabs) is carried over;
  - your columns are matched to rows by scene name first, then by QL number;
  - edits to the script's own cells are reported, not kept.
- **Layout:** `lay_out()` and `fit_zoom()` apply `LAYOUT` (widths, font sizes, zoom) and zoom out if the columns wouldn't fit `SCREEN_WIDTH`.

## .CLF details
- The layout, from OpenMixTools and checked against QL Editor 5.8.1:
  - scene title at offset 28 (16 characters);
  - comment at 84 (32 characters);
  - then per-channel names, colors, icons and on/off;
  - then Focus data and a checksum.
- Offsets live in `DEFAULT_OFFSETS` in `mic_plot_to_clf.py`, plus `clf_offsets.json` if icons have been learned.
- All board text goes through `to_ascii()`, so only plain characters reach the board.
- **Recall Safe vs Focus:** Recall Safe is a board-wide setting; Focus is stored per scene. A channel in Recall Safe ignores scene recalls entirely, labels included. If labels don't change on recall, check Recall Safe on the board.
- `tests/clf/` holds the files used to work out colors, Focus and labels.

## Adding things
| To add | Do this |
|---|---|
| A setting | Add it to `default_settings.py` with a comment. It becomes a global in `make_sheets.py` and can be set in any `show_settings.py`. Document it in `docs/SETTINGS.md`. |
| A cue type | Add it to `CUE_TYPES`. A lower-case PLOT INPUT column with that name is then read too. |
| A title mark condition | Edit `has()` in `make_sheets.py` main. |
| A SHOW tab | Build it in `make_sheets.py` main before `snapshot()`, and call `lay_out()` with a new `LAYOUT` entry. |
