# Board scenes: the SCRIPT INPUT sheet and mic_plot_to_clf.py

`make_sheets.py` writes `<OUTPUT_NAME> - SCRIPT INPUT.xlsx`. `mic_plot_to_clf.py` reads it and writes Yamaha CL/QL scenes into a .CLF file. Example: `examples/Example Show/output/Example scenes.CLF`.

## The SCRIPT INPUT sheet
This sheet is rewritten every time `make_sheets.py` runs. To keep a change:
- for mic states, edit the PLOT INPUT;
- for the default Mapping and numbering, edit the show settings;
- for anything else, re-type it after each run.

| Tab | What it's for |
|---|---|
| **Scenes** | The main grid. Each cell is `STATE name`, e.g. `ON Ana` or `SWITCH Gus`. |
| **Mapping** | What each state does on the board (from `BOARD_KEY`). |
| **Override - Mic / Color / Icon / Label** | The same grid, all blank. Type a value in a cell to force it for that one scene + channel, e.g. `Red`. |
| **People** | Color/icon per person, used when Mapping says `person`. |
| **Channels** | Set `managed = N` and the script never touches that channel. Color/icon per channel, used when Mapping says `channel`. |
| **Settings** | What the build is allowed to change (below). |
| **How to read** | A short key. |

### Mapping values
| Field | Can be |
|---|---|
| **mic** | `on`, `off` or `keep` |
| **label** | any text with `{name}` where the name goes, or `keep` |
| **color** | Blue, Orange, Yellow, Purple, Cyan, Magenta, Red, Green, Off, `person`, `channel` or `keep` |
| **icon** | an icon name, `#number`, `person`, `channel` or `keep` |

You can add your own states as new rows.

For each scene + channel, the value is picked like this:
1. An Override cell, if one is filled in.
2. Otherwise, the Mapping row for that state.
3. If that says `person` or `channel`, the value comes from the People or Channels tab.
4. `keep` leaves the board's existing value.

### Settings tab
`mutes`, `names`, `colors`, `icons`, `titles` and `comments` each take one of:

| Mode | What it does |
|---|---|
| `fill` (default) | Writes into **new** scenes. In scenes your base file already has, it doesn't overwrite; it lists each difference in the conflicts CSV. |
| `set` | Always writes, and lists what it overwrote. |
| `check` | Never writes, only lists differences. |
| `keep` | Never touches it. |

Other settings on the tab:
- **Per-scene override:** the `set_mutes` / `set_names` / `set_colors` / `set_icons` columns on the Scenes tab take `Y` (force write) or `N` (don't touch) for that scene.
- **`existing_scenes`:** what happens to a scene slot your base file already uses.
  - `merge` (default): keep the scene and apply the modes above.
  - `replace`: rebuild it.
  - `skip`: leave it alone.
- **Numbering:** `first_scene_number` (from `FIRST_SCENE`) and `scene_step`. A step of 5 leaves room to add scenes on the board later. **Only scenes in that range are ever written.** Every other scene in the base file is copied byte-for-byte.
- **Template:** `template_file` / `template_scene` (from `TEMPLATE_FILE` / `TEMPLATE_SCENE`).
- **Focus:** `focus` and `focus_params` (below).

Any Settings value can be overridden for one run with a flag, e.g. `--mutes check`, `--existing skip`, `--first-scene 300`. See `python3 mic_plot_to_clf.py build -h`.

## Two ways to get scenes onto the board

### A. Load scenes into the board (no show file needed)
1. Build without `--base`:
   ```bash
   python3 mic_plot_to_clf.py build "shows/My Show/My Show Mic Plot - SCRIPT INPUT.xlsx" --out "shows/My Show/output/My Show scenes.CLF"
   ```
   The output holds only this show's scenes. Each new scene starts as a copy of the template (`TEMPLATE_FILE`): your own board's show file, or the blank QL5 file if none is set.
2. In QL Editor, connect to the board and sync from the board to the computer.
3. Load the scenes from the .CLF into internal scene memory: select them, pick the destination numbers, and load.

Because of Focus, recalling these scenes only changes the mic channels' on/off and Name (label, color, icon). **Don't use `focus none` with this workflow**, or every recall resets the whole board to the template's settings.

### B. Write scenes into your show file
1. In QL Editor, save your show (**File > Save As**). This is the *base file*. Everything the build doesn't manage is copied from it unchanged: EQ, gain, DCAs, other channels, and scenes outside the range.
2. Build:
   ```bash
   python3 mic_plot_to_clf.py build "shows/My Show/My Show Mic Plot - SCRIPT INPUT.xlsx" --base MyShow.CLF --out "shows/My Show/output/My Show.CLF"
   ```
3. Open the output in QL Editor, spot-check a few scenes, then load it on the board.

It also writes `<out> - conflicts.csv`. This lists every place the base file's scenes differ from the sheet: scene, channel, parameter, base value, sheet value, and `kept base` or `overwritten`. Only what the sheet manages is compared:
- mic on/off, label, color and icon of the managed channels;
- scene title and comment;
- Focus.

A scene where nothing changes stays byte-for-byte the same.

## Focus: keep everything else from changing on recall
Every QL scene stores the whole board, so a normal recall resets everything. **Focus** limits what a scene recalls, and the build sets Focus on every scene it writes:

| Setting | Value | Meaning |
|---|---|---|
| `focus` | `auto` (default) | Recall only the **managed channels** (the plot's channel columns), and only the parameters below. Other channels, DCAs and mixes are never recalled. |
| | `none` | No Focus: the scene recalls everything. |
| | a scene number | Copy that stored scene's Focus as-is (from the base file, or `--focus-file`). |
| `focus_params` | `auto` (default) | **ON** if `mutes` is set; **Name** (label/color/icon) if `names`, `colors` or `icons` is set. |
| | e.g. `ON, Name` | Exactly those. |

Parameters you can list:
- ALL, HA, Input Patch, Digital Gain, HPF, EQ;
- Dynamics 1, Dynamics 2, Delay, Insert, Insert Patch, Direct Out;
- Mix Send, Mix On, Matrix Send, Matrix On;
- Fader, ON, To ST, Mono, Name.

Not supported yet: DCA Assign and Mute Assign.

## Checking files without QL Editor
```bash
python3 mic_plot_to_clf.py inspect "shows/My Show/output/My Show scenes.CLF" --channels 1-18
python3 mic_plot_to_clf.py inspect FILE.CLF --scene 205
python3 mic_plot_to_clf.py diff A.CLF B.CLF
```
- `inspect` lists each scene: title, comment, Focus, and on/off, label, color and icon per channel.
- `diff` lists the bytes that differ between two files.

## Icons
Only the `Dynamic` icon's number is known so far. Until more are learned, use `#number` for an icon; `inspect` shows the numbers.

To teach the script icon names:
1. In QL Editor, give channels different icons.
2. Save the show.
3. Export the channel-name CSV.
4. Run:
   ```bash
   python3 mic_plot_to_clf.py learn-icons MyShow.CLF InName.csv
   ```

The names are saved in `clf_offsets.json` next to the script.

## How far to trust the .CLF output
Yamaha doesn't publish the .CLF format. The layout comes from the open-source OpenMixTools project, and it was checked against QL Editor 5.8.1 files:
- scene titles, on/off, 8-character labels and all 9 colors match;
- the checksums and the file index match;
- QL Editor loaded a full show file the script wrote.

Even so, always spot-check in QL Editor before a show. `templates/` holds the blank QL5 file and the Focus data the build needs, so don't delete it.
