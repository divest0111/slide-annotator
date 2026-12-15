"""The deck being edited: working copy, rendered slides, history and inbox."""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

from pptx import Presentation

from . import config

ACTIVE = config.WORKSPACE / "active.json"
RENDER_SCRIPT = Path(__file__).with_name("render.ps1")


def write_json(path, data):
    """Write atomically: the server may be reading while another process writes."""
    tmp = path.with_name(path.name + f".{os.getpid()}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    for attempt in range(20):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if attempt == 19:
                raise
            time.sleep(0.05)


def read_json(path, default=None):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8-sig"))


class Deck:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.render_dir = self.folder / "render"
        self.prev_dir = self.folder / "prev"
        self.history_dir = self.folder / "history"
        self.inbox_dir = self.folder / "inbox"
        for d in (self.render_dir, self.prev_dir, self.history_dir, self.inbox_dir):
            d.mkdir(parents=True, exist_ok=True)

    # ---- state ----------------------------------------------------------
    @property
    def state(self):
        return read_json(self.folder / "state.json", {})

    def save_state(self, state):
        write_json(self.folder / "state.json", state)

    @property
    def working(self):
        return Path(self.state["working"])

    @property
    def last_seen(self):
        """Copy of the pptx as it was at the last rendering."""
        return self.folder / "last.pptx"

    @property
    def geometry(self):
        return read_json(self.folder / "geometry.json", {"slides": {}})

    def image(self, n, previous=False):
        return (self.prev_dir if previous else self.render_dir) / f"slide_{n:03d}.png"

    # ---- rendering ------------------------------------------------------
    def render(self, slides=None):
        """Render all slides, or only the given slide numbers."""
        snapshot = self.folder / "render_input.pptx"
        shutil.copyfile(self.working, snapshot)
        mtime = self.working.stat().st_mtime
        if sys.platform == "darwin":
            render_mac(snapshot, self.render_dir, slides)
        else:
            render_windows(snapshot, self.render_dir, slides)
        part_path = self.render_dir / "geometry_part.json"
        part = read_json(part_path)
        part_path.unlink()

        geometry = self.geometry if slides else {"slides": {}}
        geometry.update(width=part["width"], height=part["height"], count=part["count"])
        for slide in part["slides"]:
            geometry["slides"][str(slide["n"])] = {"shapes": slide["shapes"]}
        for n, slide in enumerate(Presentation(snapshot).slides, start=1):
            if str(n) in geometry["slides"]:
                geometry["slides"][str(n)]["notes"] = notes_text(slide)
        write_json(self.folder / "geometry.json", geometry)
        os.replace(snapshot, self.last_seen)   # to detect what is later changed in PowerPoint
        state = self.state
        state["rendered_mtime"] = mtime
        self.save_state(state)

    def externally_modified(self):
        """True when the working file changed outside this tool (e.g. in PowerPoint)."""
        try:
            return abs(self.working.stat().st_mtime - self.state.get("rendered_mtime", 0)) > 1
        except OSError:
            return False

    # ---- memory of past edits ----------------------------------------------
    @property
    def memory_path(self):
        return self.folder / "memory.jsonl"

    def remember(self, entry):
        """Keep every edit and revert, so later edits can avoid repeating a rejected change."""
        entry = {"time": time.strftime("%Y-%m-%d %H:%M"), **entry}
        with open(self.memory_path, "a", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def memories(self):
        if not self.memory_path.exists():
            return []
        out = []
        for line in self.memory_path.read_text(encoding="utf-8").splitlines():
            try:
                out.append(json.loads(line))
            except ValueError:
                pass
        return out

    # ---- submissions ----------------------------------------------------
    def submissions(self):
        return [(p, read_json(p)) for p in sorted(self.inbox_dir.glob("sub_*.json"))]

    def add_submission(self, annotations):
        number = len(list(self.inbox_dir.glob("sub_*.json"))) + 1
        write_json(self.inbox_dir / f"sub_{number:04d}.json",
                   {"id": number, "status": "new", "created": time.time(),
                    "annotations": annotations})
        return number


def render_windows(snapshot, out_dir, slides):
    command = ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
               "-File", str(RENDER_SCRIPT), "-Deck", str(snapshot), "-OutDir", str(out_dir)]
    if slides:
        command += ["-Slides", ",".join(str(n) for n in sorted(slides))]
    proc = subprocess.run(command, capture_output=True, timeout=600)
    if proc.returncode != 0 or not (out_dir / "geometry_part.json").exists():
        message = proc.stderr.decode(errors="replace")[-1500:]
        raise RuntimeError(f"PowerPoint rendering failed:\n{message}")


def render_mac(snapshot, out_dir, slides):
    from .mac import powerpoint
    try:
        powerpoint.render(snapshot, out_dir, slides)
    except powerpoint.PowerPointError as exc:
        raise RuntimeError(f"PowerPoint rendering failed:\n{str(exc)[-1500:]}") from None


def notes_text(slide):
    if not slide.has_notes_slide:
        return ""
    frame = slide.notes_slide.notes_text_frame
    return frame.text.replace("\v", "\n") if frame is not None else ""


def active_deck():
    info = read_json(ACTIVE)
    if not info or not Path(info["folder"]).exists():
        return None
    return Deck(info["folder"])


def open_deck(pptx_path):
    """Make a deck the active one. Edits go to <name>_edit.pptx; the original stays untouched."""
    source = Path(pptx_path).expanduser().resolve()
    if not source.is_file() or source.suffix.lower() != ".pptx":
        raise FileNotFoundError(f"找不到 pptx 檔案：{source}")
    if source.stem.endswith("_edit"):
        working = source
    else:
        working = source.with_name(f"{source.stem}_edit.pptx")
        if not working.exists():
            shutil.copy2(source, working)

    slug = re.sub(r"[^\w\-]+", "_", working.stem)[:40]
    digest = hashlib.sha1(str(working).lower().encode()).hexdigest()[:8]
    deck = Deck(config.WORKSPACE / f"{slug}-{digest}")
    if not deck.state:
        deck.save_state({"source": str(source), "working": str(working), "version": 1,
                         "changed": [], "reply": "", "history": []})
    if not deck.geometry["slides"] or deck.externally_modified():
        deck.render()
        state = deck.state
        state["version"] += 1
        deck.save_state(state)
    write_json(ACTIVE, {"folder": str(deck.folder)})
    return deck
