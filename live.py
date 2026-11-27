"""
live.py - MIDI and OSC in and out, for following and driving the show live (used by the app, gui.py).

Connections (any number of each, all at once):
  osc-in    listen on a UDP port             e.g. QLab OSC cues sending /micplot/scene 205
  osc-out   send to host:port over UDP       e.g. QLab on 127.0.0.1:53000
  midi-in   a MIDI input port, or the app's own virtual port (other apps on this Mac can send to it)
  midi-out  a MIDI output port, or the app's own virtual port

Incoming rules turn a message into an action in the app (go to a QL scene, go to the nth scene, next,
previous, GO, or just log it). Outgoing rules turn an app event (Show mode moved to a scene, GO, next,
previous) into messages to one or more connections, using the scene's details: {ql} {index} {sq} {pq}
{page} {title} {cue}. Numbers can be offset: "{ql}-200".

MIDI needs two optional packages:  pip3 install mido python-rtmidi
OSC needs nothing extra. The settings live in connections.json next to this file (not in git).
Nothing is set up or switched on until you do it in the app's Connections page.
"""
import fnmatch, json, os, queue, re, socket, struct, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG = os.path.join(HERE, "connections.json")
VIRTUAL = "Mic Plot Tools"            # name of the app's own virtual MIDI ports
LOG_SIZE = 300

try:                                  # MIDI is optional
    import mido
    mido.set_backend("mido.backends.rtmidi")
    mido.get_output_names()
    MIDI_OK, MIDI_WHY = True, ""
except Exception as e:                # ImportError, or no rtmidi backend
    mido = None
    MIDI_OK, MIDI_WHY = False, f"MIDI isn't available ({type(e).__name__}). To use it: pip3 install mido python-rtmidi"


# ------------------------------------------------------------------ OSC (1.0 over UDP)
def _pad(b):
    return b + b"\0" * (4 - len(b) % 4)


def osc_encode(address, args=()):
    tags, data = ",", b""
    for a in args:
        if isinstance(a, bool):
            tags += "T" if a else "F"
        elif isinstance(a, int):
            tags += "i"; data += struct.pack(">i", a)
        elif isinstance(a, float):
            tags += "f"; data += struct.pack(">f", a)
        elif isinstance(a, (bytes, bytearray)):         # a blob: length, then the bytes padded to a multiple of 4
            tags += "b"; data += struct.pack(">i", len(a)) + bytes(a) + b"\0" * (-len(a) % 4)
        else:
            tags += "s"; data += _pad(str(a).encode())
    return _pad(address.encode()) + _pad(tags.encode()) + data


def _read_str(d, i):
    j = d.index(b"\0", i)
    return d[i:j].decode(errors="replace"), (j + 4) & ~3


def osc_decode(d):
    """bytes -> list of (address, [args]); bundles are opened up"""
    if d.startswith(b"#bundle\0"):
        out, i = [], 16
        while i + 4 <= len(d):
            n = struct.unpack(">i", d[i:i + 4])[0]
            out += osc_decode(d[i + 4:i + 4 + n])
            i += 4 + n
        return out
    addr, i = _read_str(d, 0)
    if i >= len(d):
        return [(addr, [])]
    tags, i = _read_str(d, i)
    args = []
    for t in tags[1:]:
        if t == "i":
            args.append(struct.unpack(">i", d[i:i + 4])[0]); i += 4
        elif t == "f":
            args.append(round(struct.unpack(">f", d[i:i + 4])[0], 6)); i += 4
        elif t == "d":
            args.append(struct.unpack(">d", d[i:i + 8])[0]); i += 8
        elif t == "h":
            args.append(struct.unpack(">q", d[i:i + 8])[0]); i += 8
        elif t in "sS":
            s, i = _read_str(d, i); args.append(s)
        elif t == "b":
            n = struct.unpack(">i", d[i:i + 4])[0]; args.append(d[i + 4:i + 4 + n]); i += 4 + ((n + 3) & ~3)
        elif t == "T":
            args.append(True)
        elif t == "F":
            args.append(False)
        elif t in "NI":
            args.append(None)
    return [(addr, args)]


def parse_args(text):
    """'205 1.5 hello "two words"' -> [205, 1.5, 'hello', 'two words']"""
    out = []
    for m in re.finditer(r'"([^"]*)"|(\S+)', text or ""):
        s = m.group(1) if m.group(1) is not None else m.group(2)
        if m.group(1) is None and re.fullmatch(r"-?\d+", s):
            out.append(int(s))
        elif m.group(1) is None and re.fullmatch(r"-?\d*\.\d+", s):
            out.append(float(s))
        else:
            out.append(s)
    return out


# ------------------------------------------------------------------ templates: "{ql}-200", "/cue/{sq}/start"
def fill(template, ctx):
    return re.sub(r"\{(\w+)\}", lambda m: str(ctx.get(m.group(1), "")), str(template))


def number(template, ctx):
    """a number from a template with + and - only: "{ql}-199" -> 6. None if it isn't a number."""
    s = fill(template, ctx).replace(" ", "")
    if not re.fullmatch(r"[+-]?\d+(\.\d+)?([+-]\d+(\.\d+)?)*", s):
        return None
    total = sum(float(x) for x in re.findall(r"[+-]?\d+(?:\.\d+)?", s))
    return int(total) if total.is_integer() else total


def msc_go(cue, device=0x7F, fmt=0x10):
    """MIDI Show Control GO for a cue number (sysex data without F0 / F7). fmt 0x10 = sound, 0x01 = lighting"""
    return [0x7F, device & 0x7F, 0x02, fmt & 0x7F, 0x01] + list(str(cue).encode("ascii", "ignore"))


# ------------------------------------------------------------------ the hub
class Hub:
    """runs the connections, applies the rules, keeps a log and tells the app's pages what happened"""

    def __init__(self, scene_info=None):
        self.lock = threading.RLock()
        self.cfg = dict(connections=[], rules_in=[], rules_out=[])
        self.status = {}                     # connection id -> "listening" / "ready" / error text
        self.handles = {}                    # connection id -> socket / mido port
        self.log = []
        self.listeners = []                  # queues of the app pages listening (/api/live/stream)
        self.learn = None                    # connection id or "*" while waiting for a message to learn
        self.scene_info = scene_info or (lambda show, ql: {})
        self.stop = threading.Event()
        self.load()

    # ---- settings
    def load(self):
        try:
            with open(CONFIG, encoding="utf-8") as f:
                c = json.load(f)
            self.cfg = dict(connections=c.get("connections", []), rules_in=c.get("rules_in", []), rules_out=c.get("rules_out", []))
        except (OSError, ValueError):
            pass
        self.restart()

    def save(self, cfg):
        for k in ("connections", "rules_in", "rules_out"):
            if not isinstance(cfg.get(k), list):
                raise ValueError(f"{k} should be a list")
        ids = [c.get("id") for c in cfg["connections"]]
        if len(set(ids)) != len(ids) or not all(ids):
            raise ValueError("every connection needs its own id")
        for c in cfg["connections"]:
            if c.get("kind") not in ("osc-in", "osc-out", "midi-in", "midi-out"):
                raise ValueError(f"unknown connection kind {c.get('kind')}")
        with self.lock:
            self.cfg = dict(connections=cfg["connections"], rules_in=cfg["rules_in"], rules_out=cfg["rules_out"])
            with open(CONFIG + ".tmp", "w", encoding="utf-8") as f:
                json.dump(self.cfg, f, indent=1)
            os.replace(CONFIG + ".tmp", CONFIG)
        self.restart()

    # ---- connections
    def close_all(self):
        with self.lock:
            for cid, h in list(self.handles.items()):
                try:
                    h.close()
                except Exception:
                    pass
            self.handles.clear()
            self.status.clear()

    def restart(self):
        self.close_all()
        for c in self.cfg["connections"]:
            if not c.get("on", True):
                self.status[c["id"]] = "off"
                continue
            try:
                self.open(c)
            except Exception as e:
                self.status[c["id"]] = f"error: {e}"
                self.note("sys", f"{c.get('name') or c['id']}: {e}")
        self.push(dict(type="status", status=self.status))

    def open(self, c):
        k, cid = c["kind"], c["id"]
        if k == "osc-in":
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind((c.get("host") or "0.0.0.0", int(c["port"])))
            s.settimeout(0.5)
            self.handles[cid] = s
            threading.Thread(target=self._osc_loop, args=(c, s), daemon=True).start()
            self.status[cid] = f"listening on UDP {c['port']}"
        elif k == "osc-out":
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            self.handles[cid] = s
            self.status[cid] = f"ready: {c['host']}:{c['port']}"
        elif k in ("midi-in", "midi-out"):
            if not MIDI_OK:
                raise RuntimeError(MIDI_WHY)
            port = c.get("port") or VIRTUAL
            virtual = port == VIRTUAL
            if k == "midi-in":
                h = mido.open_input(port, virtual=virtual, callback=lambda m, c=c: self.incoming(c, "midi", m))
                self.status[cid] = f"listening on {port}" + (" (virtual)" if virtual else "")
            else:
                h = mido.open_output(port, virtual=virtual)
                self.status[cid] = f"ready: {port}" + (" (virtual)" if virtual else "")
            self.handles[cid] = h

    def _osc_loop(self, c, s):
        while not self.stop.is_set():
            try:
                data, addr = s.recvfrom(65536)
            except socket.timeout:
                if self.handles.get(c["id"]) is not s:
                    return
                continue
            except OSError:
                return
            try:
                for address, args in osc_decode(data):
                    self.incoming(c, "osc", (address, args), f"{addr[0]}:{addr[1]}")
            except Exception as e:
                self.note("in", f"{c.get('name')}: couldn't read an OSC message ({e})", conn=c["id"])

    # ---- log + pages
    def note(self, direction, text, conn=None, **extra):
        e = dict(t=time.strftime("%H:%M:%S"), dir=direction, text=text, conn=conn, **extra)
        with self.lock:
            self.log.append(e)
            del self.log[:-LOG_SIZE]
        self.push(dict(type="log", entry=e))

    def push(self, msg):
        for q in list(self.listeners):
            try:
                q.put_nowait(msg)
            except queue.Full:
                pass

    def listen(self):
        q = queue.Queue(maxsize=500)
        self.listeners.append(q)
        return q

    def unlisten(self, q):
        if q in self.listeners:
            self.listeners.remove(q)

    # ---- incoming
    @staticmethod
    def describe(kind, msg):
        if kind == "osc":
            address, args = msg
            return f"{address} {' '.join(repr(a) if isinstance(a, str) and ' ' in a else str(a) for a in args)}".strip()
        return str(msg)

    @staticmethod
    def midi_fields(m):
        """a mido message -> dict(kind, channel 1-16, number, value, cue)"""
        t = m.type
        if t == "program_change":
            return dict(kind="program", channel=m.channel + 1, number=m.program, value=m.program)
        if t in ("note_on", "note_off"):
            return dict(kind="note" if t == "note_on" and m.velocity else "note_off", channel=m.channel + 1, number=m.note, value=m.velocity)
        if t == "control_change":
            return dict(kind="cc", channel=m.channel + 1, number=m.control, value=m.value)
        if t == "sysex" and len(m.data) >= 5 and m.data[0] == 0x7F and m.data[2] == 0x02:
            cmd = {0x01: "go", 0x02: "stop", 0x03: "resume"}.get(m.data[4], f"msc {m.data[4]:#x}")
            cue = bytes(b for b in m.data[5:] if b != 0).split(b"\0")[0].decode("ascii", "ignore")
            return dict(kind="msc", channel=0, number=cmd, value=cue, cue=cue)
        return dict(kind=t, channel=getattr(m, "channel", -1) + 1, number=None, value=None)

    def incoming(self, conn, kind, msg, frm=""):
        text = self.describe(kind, msg)
        self.note("in", text, conn=conn["id"], frm=frm)
        if self.learn and self.learn in ("*", conn["id"]):
            rule = self.learned_rule(conn, kind, msg)
            self.learn = None
            self.push(dict(type="learned", rule=rule))
            return
        for r in self.cfg["rules_in"]:
            if not r.get("on", True) or r.get("from") not in ("*", conn["id"]):
                continue
            value = self.match(r, kind, msg)
            if value is False:
                continue
            act = r.get("action", "log")
            ev = dict(type="action", action=act, rule=r.get("id"), source=conn.get("name") or conn["id"])
            if act in ("scene", "index"):
                try:
                    v = float(value) + float(r.get("offset") or 0)
                except (TypeError, ValueError):
                    self.note("sys", f"rule '{r.get('name', '')}': no number in {text}")
                    continue
                ev["value"] = int(v) if v.is_integer() else v
            if act != "log":
                self.push(ev)
                self.note("sys", f"→ {act}" + (f" {ev['value']}" if "value" in ev else "") + f"  (rule {r.get('name') or r.get('id')})")

    def match(self, r, kind, msg):
        """the rule's value if the message matches (None if the rule takes no value), else False"""
        if r.get("type", "osc") != kind:
            return False
        if kind == "osc":
            address, args = msg
            pat = r.get("address") or "*"
            if not fnmatch.fnmatchcase(address, pat):
                return False
            src = r.get("value", "arg0")
            if src.startswith("arg"):
                i = int(src[3:] or 0)
                return args[i] if i < len(args) else None
            if src == "address":                       # the last number in the address: /cue/205/start -> 205
                nums = re.findall(r"\d+(?:\.\d+)?", address)
                return nums[-1] if nums else None
            return None
        f = self.midi_fields(msg)
        if r.get("midi_kind", "program") != f["kind"]:
            return False
        if int(r.get("channel") or 0) not in (0, f["channel"]):
            return False
        num = r.get("number")
        if num not in (None, "") and f["kind"] != "msc" and str(num) != str(f["number"]):
            return False
        if f["kind"] == "msc" and num not in (None, "") and str(num) != str(f["number"]):
            return False
        src = r.get("value", "number")
        return f["cue"] if f["kind"] == "msc" else (f["value"] if src == "value" else f["number"])

    def learned_rule(self, conn, kind, msg):
        rule = dict(id=f"in{int(time.time() * 1000) % 10 ** 9}", name="", on=True, **{"from": conn["id"]}, type=kind, action="scene", offset=0)
        if kind == "osc":
            address, args = msg
            rule.update(address=address, value="arg0" if args else "address")
        else:
            f = self.midi_fields(msg)
            rule.update(midi_kind=f["kind"], channel=f["channel"], value="number")
        return rule

    # ---- outgoing
    def event(self, ev):
        """an event from the app (show, type scene/go/next/prev, ql, index, remote) -> send what the rules say"""
        ctx = dict(self.scene_info(ev.get("show"), ev.get("ql")) or {})
        ctx.update({k: ev[k] for k in ("ql", "index") if ev.get(k) is not None})
        sent = []
        for r in self.cfg["rules_out"]:
            if not r.get("on", True) or r.get("on_event", "scene") != ev.get("type"):
                continue
            if ev.get("remote") and not r.get("also_remote"):
                continue                      # a move that came in from a message isn't sent straight back
            for cid in (r.get("to") if isinstance(r.get("to"), list) else [r.get("to")]):
                sent.append(self.send_rule(r, cid, ctx))
        return sent

    def send_rule(self, r, cid, ctx):
        conn = next((c for c in self.cfg["connections"] if c["id"] == cid), None)
        if not conn:
            return f"no connection {cid}"
        if conn["kind"] == "osc-out":
            address = fill(r.get("address", "/"), ctx)
            args = []
            for a in parse_args(r.get("args", "")):
                if isinstance(a, str) and "{" in a:
                    n = number(a, ctx)
                    a = n if n is not None else fill(a, ctx)
                args.append(a)
            return self.send_osc(conn, address, args)
        if conn["kind"] == "midi-out":
            kind = r.get("midi_kind", "program")
            ch = max(1, min(16, int(r.get("channel") or 1))) - 1
            if kind == "msc":
                cue = fill(r.get("number", "{ql}"), ctx)
                return self.send_midi(conn, mido.Message("sysex", data=msc_go(cue, int(r.get("device") or 0x7F))) if MIDI_OK else None)
            n = number(r.get("number", "{ql}"), ctx)
            v = number(r.get("value", "127"), ctx)
            if n is None:
                self.note("sys", f"rule '{r.get('name', '')}': {r.get('number')} isn't a number for this scene")
                return "no number"
            n, v = max(0, min(127, int(n))), max(0, min(127, int(v if v is not None else 127)))
            if not MIDI_OK:
                return self.send_midi(conn, None)
            msg = {"program": lambda: mido.Message("program_change", channel=ch, program=n),
                   "note": lambda: mido.Message("note_on", channel=ch, note=n, velocity=v),
                   "cc": lambda: mido.Message("control_change", channel=ch, control=n, value=v)}[kind]()
            return self.send_midi(conn, msg)
        return f"{conn.get('name')} isn't an output"

    def send_osc(self, conn, address, args):
        h = self.handles.get(conn["id"])
        if not h:
            self.note("sys", f"{conn.get('name')}: not open ({self.status.get(conn['id'], 'off')})")
            return "not open"
        try:
            h.sendto(osc_encode(address, args), (conn["host"], int(conn["port"])))
            self.note("out", self.describe("osc", (address, args)), conn=conn["id"])
            return "sent"
        except OSError as e:
            self.note("sys", f"{conn.get('name')}: {e}")
            return str(e)

    def send_midi(self, conn, msg):
        h = self.handles.get(conn["id"])
        if not h or msg is None:
            self.note("sys", f"{conn.get('name')}: not open ({self.status.get(conn['id'], MIDI_WHY or 'off')})")
            return "not open"
        h.send(msg)
        self.note("out", str(msg), conn=conn["id"])
        return "sent"

    def test(self, a):
        """send one message by hand from the Connections page"""
        conn = next((c for c in self.cfg["connections"] if c["id"] == a.get("to")), None)
        if not conn:
            raise ValueError("pick a connection to send to")
        if conn["kind"] == "osc-out":
            return self.send_osc(conn, a.get("address") or "/", parse_args(a.get("args", "")))
        if conn["kind"] == "midi-out":
            r = dict(midi_kind=a.get("midi_kind", "program"), channel=a.get("channel", 1), number=a.get("number", "0"), value=a.get("value", "127"))
            return self.send_rule(r, conn["id"], {})
        raise ValueError("that connection is an input")

    def state(self):
        ports = dict(inputs=[], outputs=[])
        if MIDI_OK:
            try:
                ports = dict(inputs=mido.get_input_names(), outputs=mido.get_output_names())
            except Exception:
                pass
        with self.lock:
            return dict(config=self.cfg, status=self.status, log=self.log[-120:], midi=dict(ok=MIDI_OK, why=MIDI_WHY, virtual=VIRTUAL, **ports),
                        learning=self.learn)
