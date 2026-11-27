# Script follow

Script follow listens to the show (a vocal feed, processed on your Mac) and follows along in the script:
- it highlights where the actors are;
- it tells you when each GO is due, and whether you took it late;
- only if you choose, it moves Show mode or sends the cue.

**It's off unless you switch it on**, in two places:

- **Overall:** sidebar › **Live › Script follow** › **Switch script follow on** (the **On** box there switches it off again). While it's off, none of it loads or runs: Show mode, the run sheet and MIDI & OSC are exactly as they are without it.
- **Per show:** the **on for this show** box next to the show. A show that isn't on has no 📜 Script view and no follow bar, and can't be followed.

**Nothing listens or runs a model until you press ▶ Start following**, and it all stops when you press ■ Stop or close the app. See [Resources](#resources).

![The script view, following along](images/script-follow.png)

## Getting started

1. **Add the script.** Use a `.txt` or Word `.docx` file (see [the script format](#the-script)), via **Script follow › Add / replace the script**. It goes in the show's `script/` folder.
2. **Check where the GOs are.** The page shows how many scenes have a GO place. These places come from the following, in order:
   - `{GO 237}` marks in the script;
   - places you set by hand;
   - quotes in the plot's GO cues, such as `Ana: "...if only you knew"`, found near the scene's page.

   Open **📜 Script** in Show mode and click a word to put any missing cue right after it.
3. **Pick what it does** (the next section) and **which recognizers** it uses.
4. **▶ Start following** (on the settings page, or in Show mode's follow bar).

The **⌨ Type** button in the 📜 Script view lets you try it with no audio. You type or paste lines and it follows them. You can also set the vocal feed to **a recording** and play one back at real speed.

## What it does

| Mode | Does |
|---|---|
| **Watch** | Only shows where the actors are. |
| **Verify** | Shows **GO 237 now** when its place is reached, and **late 2.3 s** if you haven't gone yet. When you take the GO (keys, the ▶ button, a USB button that types a key, or a MIDI footswitch through MIDI & OSC), it says on time / late / early. It never moves anything by itself. |
| **Auto-advance** | Moves Show mode at the GO, but only when it's at least *this* sure and only to the next scene. It sends nothing. |
| **Auto-advance + send** | The same, and sends what your MIDI & OSC rules say. This happens only if **📤 Send** is also on: two switches, on purpose. |

Each GO fires once. After a cue's place has been passed, going back over it doesn't fire it again. "We're here now" before the cue arms it again. If a GO's place was **skipped** (the actors jumped past it), it says so instead of calling it on time.

Each run's cues (when due, when taken, how late) are saved in `script/sessions/`.

## Show mode

![Karaoke view](images/script-karaoke.png)

- **📜 Script view.** It has three styles, plus A− / A+:
  - **Document**: the whole script, with the current line and word highlighted and cues as chips in the text.
  - **Rolling lines**: a few lines before (dim), the current line big, and the lines coming up.
  - **Karaoke**: the current line, huge, filling in word by word.

  Click any word for **We're here now** (sets the place by hand) or **Put the cue here**. **Recognizers** shows what each one heard, its delay, and whether it agrees.
- **The follow bar.** It appears in the Scene view and the run sheet:
  - a colored dot: green = sure, amber = unsure or holding, red = lost, gray = not following;
  - the current line, "GO 237 in 12 words", the due / late banner, and Start / Stop.

## Resources

- **The local model server.** Whisper, Parakeet, the script check and meaning match run in a separate process with their own Python (`follow/.venv`). The app starts it only when you start following with one of them, loads only those models, and stops it (freeing the memory) when you stop. Switch it off under **Resources** and those recognizers aren't used at all. Apple's recognizer and Vosk run inside the app and use little power.
- **Ollama** (the decider) is started only if the decider is on and Ollama isn't already running, and stopped again with following. If you started Ollama yourself, it's left alone.
- **Show mode's live link.** The page's connection to the follower: **only while following** (the default) or **always while Show mode is open**. It's tiny either way.

### Installing the models

```bash
follow/install_models.sh
```

This takes about 10 GB, once. It installs:
- a Python 3.12 environment in `follow/.venv` with MLX Whisper, Parakeet, PyTorch / transformers and sentence-transformers;
- the models: Whisper large-v3 turbo, Parakeet 0.6B, wav2vec2-base, MiniLM;
- Vosk and a model in `follow/models/`;
- Ollama, with `qwen2.5:3b` and `nomic-embed-text`.

To remove them: `rm -rf follow/.venv follow/models`, `ollama rm qwen2.5:3b nomic-embed-text`, and the models in `~/.cache/huggingface`.

## Recognizers

![Script follow settings](images/follow-settings.png)

| Kind | Delay | Good at | Needs |
|---|---|---|---|
| **Apple on-device** | ~0.3 s | Speech. No setup, free. | Nothing. macOS asks once to allow speech recognition and the microphone. |
| **Whisper** (on this Mac) | ~1 s | Most accurate, best in songs. | The local model server |
| **Parakeet** (on this Mac) | ~0.5 s | Very accurate on speech, fast. Can't take hints. | The local model server |
| **Vosk, script words only** | ~0.2 s | Fast, light, can only hear the script's words. | `install_models.sh` |
| **Server on a workstation** | network + model | Big models on a big GPU. | An OpenAI-style transcription server (`follow/worker.py`, or e.g. speaches) |
| **Script check (align)** | ~0.3 s | Songs: "does the audio sound like the next words?" | The local model server, or the workstation |
| **Typed / simulated** | n/a | Trying it out, rehearsing, nudging it when the audio's bad. | Nothing |
| Band follower | | *planned* (see below) | |

Any recognizer can have a **fallback**. If it fails (a package is missing, or the workstation is off the network), the fallback takes over and it's used again once it's back. For example: workstation → Whisper on this Mac → Apple.

### Combining them

Only the combinations that make sense:

- **One recognizer**: start here.
- **Fast + accurate.** A streaming one (Apple or Vosk) moves the place right away; that move shows as a light "probably here". A slower, more accurate one (Whisper, Parakeet or the workstation) confirms or corrects it. If the accurate one goes quiet, the fast one carries on alone.
- **Speech + singing.** One recognizer is used for spoken lines and another for sung lines; the script says which lines are sung. For example: Apple for speech, Whisper for songs.
- **Vote.** 2–3 recognizers run on the same audio. Their evidence is added up, and "2/3 agree" shows next to the confidence.
- **Compare.** One leads and the others are only shown next to it. Use it in rehearsals to see which works best with your cast and PA.

On top of any of these:
- **Script check** (align) adds its evidence.
- **Meaning match** and the **decider** help with paraphrases.

### Script-specific help (the three "training" scenarios)

1. **Hints (built in).** Each recognizer that can take them gets the lines coming up:
   - Whisper and workstation servers get them as their prompt;
   - Apple gets them as phrases to expect;
   - Vosk can *only* hear the words near here.

   Names and odd words come out right. It's on by default; there's a tick box per recognizer.
2. **Script check (built in, needs a model).** wav2vec2 gives letter probabilities for the last few seconds of audio. Each stretch of the next lines is scored against them ([follow/ctc.py](../follow/ctc.py)). It doesn't have to understand the words, only check them, so it holds up in songs.
3. **Your own fine-tuned model (planned workflow; the app side is ready).**
   - Tick **Save what it hears** during rehearsals. The audio goes to `script/recordings/`.
   - Line the recordings up with the script to label them. This is the planned step: the follower already knows where each word was said.
   - Fine-tune Whisper (LoRA) or Parakeet on the result, on a workstation with an NVIDIA GPU. A few hours of audio is enough.
   - Put the fine-tuned model's folder or name in that recognizer's model box. Nothing else changes.

## Meaning match and the decider

Both only add evidence; the follower still has to agree before it moves.

- **Meaning match.** A small embedding model compares what was just said with the nearby lines by meaning: "I didn't miss the train, I let it leave" ≈ "I didn't miss it. I let it go." It takes about 10–30 ms per check.
  - On this Mac: the local model server (model `all-MiniLM-L6-v2`).
  - Or any OpenAI-style `/embeddings` server: Ollama here or on the workstation, e.g. `nomic-embed-text`.
- **Decider.** A small LLM is asked "which of these lines was that?" only while the follower is unsure or lost, and at most every few seconds. It runs on any OpenAI-style chat server:
  - Ollama or LM Studio on this Mac, e.g. `qwen2.5:3b` (~0.1–0.6 s an answer on an Apple Silicon Mac). A bigger one like `qwen2.5:7b` should catch more paraphrases if the Mac has the memory (`ollama pull qwen2.5:7b`, then put its name in the decider's box);
  - or a bigger model on the workstation.

## How it keeps its place

It doesn't need every word right. The script is known, so it only asks "which line, which word?" ([follow/tracker.py](../follow/tracker.py)):

- **Changed words / paraphrase.** Words are matched by spelling and by sound ("Wren" ≈ "rain"). Rare words (names, places) count a lot; "the" and "and" hardly count. An extra or missing word only costs a little. A paraphrase that keeps a couple of the line's real words still lands on the line; one that keeps none doesn't move it (meaning match helps there).
- **Skipped lines.** Jumping ahead is allowed, but the further it goes, the more it costs. A big jump must be seen twice in a row, or be a very strong match.
- **Lines out of order.** Small jumps back are allowed; bigger ones need confirming. Cues never fire twice.
- **Ad-libs, applause, music with no words.** Nothing matches, so it **holds** where it is and says so. After a while it widens its search (**lost**).
- **Always:** click a word for **We're here now**.

## The script

Use plain text or Word, in the show's `script/` folder:

```
ACT ONE
PAGE 12                      a page number (also: p. 12, [p12], - 12 -)
SCENE 3: The diner           headings: shown, not listened for
WREN: Here's the line.       a speaker and their line
And this carries on.         lines without NAME: belong to the last speaker
WREN                         a NAME on its own line: the lines under it are theirs
(He sits.)  [Lights shift]   stage directions: shown, not listened for
SONG: Harbor Lights          the lines after this are sung …
♪ Every rope and every sail  … or mark one sung line with ♪
END SONG
{GO 237}  {SQ 12 thunder}    a cue goes right after the word before it
```

Words inside `( )` or `[ ]` in a line are directions and are never listened for. Numbers are matched as they're said ("1969" ≈ "nineteen sixty nine").

## Audio

- **Vocal feed:** an input, and which channel of a multichannel interface (0 = all mixed). Or **a recording** played back at real speed, to rehearse the follower without a cast. It uses `ffmpeg` (`brew install ffmpeg`).
- **Save what it hears:** recordings go to `script/recordings/` (for testing later and for scenario 3).

## The workstation

On a workstation with an NVIDIA GPU:

```bash
pip install faster-whisper torch transformers sentence-transformers numpy
python3 follow/worker.py --port 8000 --whisper large-v3
```

In the app, add the workstation as a recognizer: `http://<that machine>:8000/v1`. For the Script check, the server box takes `http://<that machine>:8000`. Give it a fallback on this Mac for when the box isn't there. There's no password unless you add `--key` (on both ends), so use it only on your own network.

## Planned

- **Band follower.** A second input follows the band against a rehearsal recording of each number (chroma features + online DTW, like score-following systems), so it knows where it is in the music when nobody's singing. The engine slot and the band input settings are already there.
- **Cue-level sending.** Send each SQ / PQ at its place (not only the scene GO), through MIDI & OSC.
- **Auto-labeling rehearsal recordings** for fine-tuning (scenario 3).

## Files

- `follow.json`: your recognizers, servers and inputs (not in git).
- `follow/`: the follower:
  - `core.py`: combining, cues, verify;
  - `tracker.py`: keeping the place;
  - `script.py`: reading the script;
  - `engines.py`: the recognizers;
  - `ctc.py`: the script check;
  - `decider.py`: meaning match and the decider;
  - `audio.py`: the inputs;
  - `apple_speech.swift`: the Apple helper, built the first time it's used;
  - `worker.py`: the model server (on this Mac, started by the app; on a workstation, by you);
  - `install_models.sh`: installs the models;
  - `.venv/` and `models/`: the installed models (not in git).
- In each show: `script/` holds the script, `anchors.json` (cue places set by hand), `sessions/` and `recordings/`.
