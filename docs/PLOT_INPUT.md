# The PLOT INPUT sheet

This is the source of truth for a show: a plain-text mic plot. Only the **text** in it counts. Its cell colors are only there to make it easier to read.

Example: `examples/Example Show/Example - PLOT INPUT.xlsx`.

There are two ways to start one:
- `new_show.py` makes a blank one, with your channel columns already in place.
- `plot_to_input.py` drafts one from a color-coded plot (see the end of this guide).

## Plot tab
One row per scene, in show order. Row 1 is the header. Column order doesn't matter; the names do.

| Column | What goes in it |
|---|---|
| `ql` | Optional. A fixed QL scene number for this row; the rows after it count on from there. Normally empty: the first scene is `FIRST_SCENE` and each scene is one more than the one before. The app's Quick changes fill it in when you cut a scene, so a cut leaves a gap instead of renumbering every later scene. |
| `act` | Act number (1, 2…). The SHOW sheet puts an act bar where it changes. |
| `scene` | Scene / song name. It's shortened to 16 characters for the board (`TITLE_SHORTEN` setting). |
| `page` | Script page, any text (`42`, `1.12`). Optional. Shown in the run sheets' Pg column. |
| `cue` | GO cue. Also becomes the board's scene comment (32 characters). For several cues, put one per line. |
| `sq` | Sound (QLab) cues, one per line: `SQ12: Thunder (1.4)`. Optional. |
| `pq` | Projection cues, one per line: `PQ4: Moon (2.10)`. Optional. |
| `shared` | `Y` = shared-lead / ensemble number. Shows ◆ in the SHOW sheet and does nothing on the board. |
| `notes` | Anything else about the scene, one per line. A note with a `?` also goes to Questions. |
| `ch1`, `ch2` … | One column per **board** channel. `ch17 (mic 16)` means mic pack 16 is on board channel 17. A channel with no column is never touched. |

### Page numbers
- **GO cues:** the `page` column is the page of the scene's GO cue. It shows in the run sheets' Pg column, in Show mode and in the cue lists.
- **Sound / projection (and other typed) cues:** end the cue with its page: `SQ12: Thunder (2.41)` (act.page), `(p41)` or `(41)`. The app shows it as a page tag and in the cue lists' Page column. Imported cue sheets are written this way.
- **Mic cues inside a scene** (a mid-scene change, a line, a solo): add `| page: 43` to the mic cell.

### Cues
A cue line is a **type** when it starts with one of these: `SQ`, `PQ`, `LQ`, `FADE`, `BAND`. For example `SQ12: …`, `LQ 44: …`, `FADE: …`. The types are listed in the `CUE_TYPES` setting.

Typed cues:
- are colored by type in the run sheets;
- can put a symbol in front of the scene name (`TITLE_MARKS`).

Sound and projection cues:
- turn the GO cue cell light orange (`QLAB_CUES`);
- are never sent to the board's comment (`OFF_BOARD_CUES`).

Typed cues can go in any of three places:
- the `cue` column, with the type in front;
- a column named after the type: `sq`, `pq`, `lq`, `band`. A line there without a type gets it added;
- nowhere: leave the columns out, or empty.

A suggested format, so the sheets read the same for every show, is `SQ#: what (act.page)`.

## Mic cells
```
STATE Name (Role) | kind: text | kind: text
```

| STATE | Means | Example |
|---|---|---|
| `ON` | mic on | `ON Ana (Queen)` |
| `LEAD` | mic on, main singer/talker | `LEAD Ana (Queen)` |
| `LINE` | mic on, one line only | `LINE Ben (Jester) \| line: "Who goes there?"` |
| `OFF` | onstage, mic off | `OFF Cara (Maid)` |
| `SWITCH` | mic pack moving, mic off | `SWITCH Eli > Gus` (from > to) |
| `OUT` or blank | offstage, mic off | `OUT Ana` (the name is optional) |
| `ON-OFF` | ↘ on at the GO, goes off during the scene | `ON-OFF Ana \| when: off after her verse` |
| `OFF-ON` | ↗ off at the GO, goes on during the scene | `OFF-ON Ben \| when: on for the reprise` |
| `ON-OFF-ON` | ↕ on at the GO, goes off and on again (or more) | `ON-OFF-ON-OFF Cara` is read the same way |
| `OFF-ON-OFF` | ↕ off at the GO, goes on and off again (or more) | |

**Mic changes during a scene** (`ON-OFF` and the rest): the board recalls the mic as the first word says, so you only push the change mid-scene. On the board they're purple, like a one-liner, with a symbol in front of the name: `-Ana` (goes off), `+Ben` (goes on), `!Cara` (several changes); one line stays `*Name`. In the sheets the symbols are ↘ ↗ ↕ (★ for one line), listed in the Legend. A `when:` note says when it happens; it shows in the run sheets' Leads column and in Show mode. Change the board labels / colors with the `BOARD_KEY` setting.

- `(Role)` is optional.
- If a cell has no name, the last name in that column is used.
- For a `SWITCH`, the from/to can be left out. They're worked out from the cells around it.

Notes on a mic cell go after `|`, each starting with its kind:

| kind | Means |
|---|---|
| `solo:` | a solo (♪ in the run sheets) |
| `line:` | the words of a one-liner (★). To show the order lines come in, start with `1st:`, `2nd:` … e.g. `line: 1st: "…"` |
| `early shows:` | different in the first shows. Gets a † flag; re-store that scene by hand later. |
| `question:` | listed under Questions |
| `when:` | when a mid-scene change happens (`ON-OFF`, `OFF-ON` …), e.g. `when: off after her verse` |
| `page:` | the script page of that mic's cue: a mid-scene change, a line or a solo, e.g. `page: 43`. Shown as (p43) / a page tag. |
| `note:` | anything else |

## Notes tab
General notes, one per row (not tied to one scene). They show in the SHOW sheet's Legend & Notes tab.

## Importing a sound / projection cue sheet
Instead of typing the `sq` / `pq` columns, import your cue list. In the app: **Board & files › Sound / projection cue sheet** (or the last step of **New show**). Command line:
```bash
python3 cues_import.py "shows/My Show" "My cue sheet.xlsx"            # where each cue would go
python3 cues_import.py "shows/My Show" "My cue sheet.xlsx" --write    # put them in
```
The cue sheet is an .xlsx (first tab) or .csv with a header row. Columns are found by name; only a cue number and a description are required:

| Column | Header names it looks for |
|---|---|
| page | Page, Pg, Script page |
| cue number | Cue Number, Number, #, Q (e.g. `1`, `0.5`, or `SQ12`) |
| act | Act |
| what you take it on | Cue, GO, When, Trigger |
| what it is | Sound, What, Description, Effect, Content |
| type (optional) | Type, Dept: Sound / Projection / SQ / PQ |

A cue is a projection cue (PQ) when its type says so, its number starts with PQ, or its description mentions projection or video; otherwise it's a sound cue (SQ). Each goes in as `SQ12: Thunder (2.41)` (act.page). Runs of the same cue in one scene are combined: `SQ8-11: Rifle shot x4 (2.86)`.

Which scene each cue goes in:
1. a cue number the plot already has stays in its scene, so re-importing an updated sheet keeps your placement;
2. a new cue goes in the last scene starting at or before its page (its act and its GO text break ties).

You see every placement first and can move any (in the app: change its scene; command line: `--move PQ1.25=241`). The sheet then replaces every SQ / PQ line in the plot; other cue types are left alone, and the old PLOT INPUT goes to `backups/`. Example: `examples/Example Show/cue sheets/Example cue sheet.xlsx`.

## Show notes tab (optional)
Things you can't fix now, to remember or do while running the show. Columns:

| Column | What goes in it |
|---|---|
| `from` | First QL scene it's about. Empty = the whole show. |
| `to` | Last QL scene (empty = just `from`). |
| `ch` | Board channel it's about (optional): that mic gets a red ⚠ and border in the Mic Grid. |
| `kind` | `board` (a workaround on the board, e.g. press GO twice), `mic` (a mic / label isn't what the board says), `remind` (something to remember), `cue` (a cue that's different), `fix` (to fix later). |
| `note` | The note. |

They show in red under the scene name on the run sheets (on the first and last scene of their range), on a Show Notes tab, in Show mode (on every scene of their range, and in "Coming up"), on the dashboard and in print. The app's Quick changes tab can add them for you: when you cut a scene ("press GO twice"), or with **Not now: note it** next to a board step you don't have time for.

## Cast tab (optional, used by the app)
Columns `actor`, `role`, `ch`: who's on which board channel at the start. The app uses it to suggest names, and fills in the name when you mark a mic on in a column that has no name above it yet. The scripts ignore it.

## Editing in the app
The app's **Mic plot** tab edits this same file (see README > The easy way: the app). It rewrites the Plot, Notes and Cast tabs (mic cells colored by state) and keeps any other tabs. Before each save it copies the old file to the show's `backups/` folder.

## Drafting from a colored plot
```bash
python3 plot_to_input.py "shows/My Show/My Show mic plot.xlsx" --out "shows/My Show/My Show - PLOT INPUT.xlsx"
```
It reads the first tab of the colored plot:
- **Header row:**
  - One cell says `Song/Scene`; scene names are in that column.
  - Each cell to its right holds the **board channel** number of that mic column.
  - `16 (17 on board)` means mic pack 16 is on board channel 17.
  - Columns whose header isn't a number (like "Notes") are not mic columns.
- **Rows:** one per scene; blank rows are skipped.
  - A row starting with `ACT` starts a new act.
  - If an `ACT` row has `MIC SWITCH` cells, an `INTERMISSION` scene is added, with all mics off and those switches happening in it.
- **Mic cells:** `Actor (Role)` plus a fill color. The color is matched to the nearest of these (`STATE_COLORS` in plot_to_input.py):
  - green = ON;
  - yellow = OFF;
  - pink = SWITCH;
  - no fill = offstage.

  A bold name on green means LEAD.
- **Bold scene name:** shared = Y.
- **Merged cells:** count for every row they cover.
- **Comments:**

  | On | Starting with | Goes to |
  |---|---|---|
  | a scene name | `Cue…` | the cue column |
  | a scene name | anything else | notes |
  | a mic cell | `One line…` | LINE + `line:` |
  | a mic cell | `Solo…` | `solo:` |
  | a mic cell | mentions "first 2 shows" | `early shows:` |
  | a mic cell | contains `?` | `question:` |
  | a mic cell | anything else | `note:` |
  | above the header | anything | the Notes tab: move each one onto the right cell yourself |

**Running it again overwrites the PLOT INPUT.** Once you've started editing the PLOT INPUT, keep editing it, not the colored plot.

The example colored plot (`examples/Example Show/Example mic plot.xlsx`) uses every rule once. Its second tab says which cell shows which rule.
