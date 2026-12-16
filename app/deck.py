"""The deck being edited: working copy, rendered slides, history and inbox.

Three places per deck:
  workspace/<deck>/                         the annotator's scratch: rendered slides, the inbox.
                                            Made again when needed, safe to delete.
  <folder of the pptx>/old_versions/        earlier versions as pptx files (<name>_<time>_v<n>.pptx),
                                            for 退回上一版; only the newest keep_versions are kept.
  <folder of the pptx>/.slide-annotator/<name>/
                                            what belongs to this presentation and nobody else: its notes
                                            (decisions for this deck), the record of edits and of what
                                            the user rejected or rewrote, and its full log. It sits with
                                            the presentation, in the user's own project folder.
"""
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
NOTES = ".slide-annotator"      # next to the pptx: this presentation's own records
LATEST = "_latest"              # <name>_latest.pptx: the newest edited version, next to the original
OLD_LATEST = "_edit"            # what earlier versions called it; such a file keeps being used
VERSIONS = "old_versions"       # next to the pptx: its earlier versions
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


# A change of ours that has taken longer than this (s) has died; the file is then judged as usual.
CHANGING_AT_MOST = 300


class Deck:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.render_dir = self.folder / "render"
        self.prev_dir = self.folder / "prev"
        self.inbox_dir = self.folder / "inbox"
        for d in (self.render_dir, self.prev_dir, self.inbox_dir):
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
    def name(self):
        """The presentation's name, without the _latest (or _edit) of the working copy."""
        stem = self.working.stem
        for suffix in (LATEST, OLD_LATEST):
            if stem.endswith(suffix):
                return stem[:-len(suffix)]
        return stem

    @property
    def history_dir(self):
        """Earlier versions, in the user's project next to the presentation (see the module doc)."""
        return self.working.parent / VERSIONS

    @property
    def notes_dir(self):
        """This presentation's own records, in the folder the pptx is in (see the module doc)."""
        return self.working.parent / NOTES / self.name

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
    def render(self, slides=None, pictures=None):
        """Render all slides, or only the given slide numbers. `pictures`: the ones of them that
        look different; the rest only had their notes changed, which needs no PowerPoint."""
        snapshot = self.folder / "render_input.pptx"
        shutil.copyfile(self.working, snapshot)
        mtime = self.working.stat().st_mtime
        draw = slides if pictures is None else pictures
        geometry = self.geometry if slides else {"slides": {}}
        if draw or slides is None:
            if sys.platform == "darwin":
                render_mac(snapshot, self.render_dir, draw)
            else:
                render_windows(snapshot, self.render_dir, draw)
            part_path = self.render_dir / "geometry_part.json"
            part = read_json(part_path)
            part_path.unlink()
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

    def changing(self, on):
        """Say that this tool itself is putting a new working file in place and rendering it
        (edit.replacing), so nobody takes that for a change made elsewhere meanwhile."""
        state = self.state
        if on:
            state["changing"] = time.time()
        else:
            state.pop("changing", None)
        self.save_state(state)

    def externally_modified(self):
        """True when the working file changed outside this tool (e.g. in PowerPoint)."""
        state = self.state
        if time.time() - state.get("changing", 0) < CHANGING_AT_MOST:
            return False
        try:
            return abs(self.working.stat().st_mtime - state.get("rendered_mtime", 0)) > 1
        except OSError:
            return False

    # ---- memory of past edits ----------------------------------------------
    @property
    def memory_path(self):
        return self.notes_dir / "memory.jsonl"

    def remember(self, entry):
        """Keep every edit and revert, so later edits can avoid repeating a rejected change."""
        entry = {"time": time.strftime("%Y-%m-%d %H:%M"), **entry}
        self.notes_dir.mkdir(parents=True, exist_ok=True)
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


# What a failed render means, in one line the user can act on. All of these are put right in the
# settings' PowerPoint pane.
RENDER_PROBLEMS = [
    (("-1743", "not authorized", "未獲授權", "不允許"), "沒有控制 PowerPoint 的權限：在「自動化」打開 PowerPoint"),
    (("operation not permitted", "permission denied", "沒有權限"), "macOS 擋下了：到設定打開「取用其他 App 的資料」"),
    (("巨集", "macro"), "PowerPoint 沒有啟用巨集：再試一次，問的時候按「啟用巨集」"),
    (("找不到 microsoft powerpoint", "not found"), "找不到 Microsoft PowerPoint"),
]


class RenderError(RuntimeError):
    """PowerPoint did not turn the slides into pictures. The message is the line to act on when
    the cause is a known one; `detail` is what was reported; `settings` names the settings pane
    where it is put right (the page offers a button to it)."""
    def __init__(self, text):
        self.detail = text[-1500:]
        low = text.lower()
        known = next((message for keys, message in RENDER_PROBLEMS if any(k in low for k in keys)), None)
        self.settings = "powerpoint" if known else None
        super().__init__(known or f"PowerPoint rendering failed:\n{self.detail}")


def render_windows(snapshot, out_dir, slides):
    # PowerPoint does not make the folder it exports into: without it the export fails behind an
    # error box that waits for a click, on a PowerPoint nobody can see.
    out_dir.mkdir(parents=True, exist_ok=True)
    command =["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
               "-File", str(RENDER_SCRIPT), "-Deck", str(snapshot), "-OutDir", str(out_dir)]
    if slides:
        command += ["-Slides", ",".join(str(n) for n in sorted(slides))]
    proc = subprocess.run(command, capture_output=True, timeout=600)
    if proc.returncode != 0 or not (out_dir / "geometry_part.json").exists():
        raise RenderError(proc.stderr.decode(errors="replace"))


def render_mac(snapshot, out_dir, slides):
    from .mac import powerpoint
    try:
        powerpoint.render(snapshot, out_dir, slides)
    except (powerpoint.PowerPointError, PermissionError) as exc:     # PermissionError: macOS keeps
        raise RenderError(str(exc)) from None                         # this app out of PowerPoint's folder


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


def close_deck():
    """No deck is the active one any more. Its records and pictures stay, so it opens again at once."""
    ACTIVE.unlink(missing_ok=True)


def open_deck(pptx_path):
    """Make a deck the active one. Edits go to <name>_latest.pptx; the original stays untouched."""
    source = Path(pptx_path).expanduser().resolve()
    if not source.is_file() or source.suffix.lower() != ".pptx":
        raise FileNotFoundError(f"找不到 pptx 檔案：{source}")
    if source.stem.endswith((LATEST, OLD_LATEST)):
        working = source
    else:
        older = source.with_name(f"{source.stem}{OLD_LATEST}.pptx")
        working = older if older.exists() else source.with_name(f"{source.stem}{LATEST}.pptx")
        if not working.exists():
            shutil.copy2(source, working)

    deck = Deck(workspace_for(working))
    if not deck.state:
        deck.save_state({"source": str(source), "working": str(working), "version": 1,
                         "changed": [], "reply": "", "history": []})
    if not deck.geometry["slides"] or deck.externally_modified():
        deck.render()
        state = deck.state
        state["version"] += 1
        deck.save_state(state)
    move_old_records(deck)
    write_json(ACTIVE, {"folder": str(deck.folder)})
    return deck


def workspace_for(working):
    """The annotator's own folder for a working copy: its name and a hash of its path."""
    slug = re.sub(r"[^\w\-]+", "_", working.stem)[:40]
    digest = hashlib.sha1(str(working).lower().encode()).hexdigest()[:8]
    return config.WORKSPACE / f"{slug}-{digest}"


class RenameError(ValueError):
    pass


def rename_deck(deck, new_name):
    """Give the presentation a new name. Everything that carries the name moves with it, so its
    records and earlier versions stay attached to it: the original, the working copy, its records
    (.slide-annotator/<name>/), its earlier versions (old_versions/<name>_*.pptx) and the
    annotator's own folder for it. All or nothing: if one move fails, the others are undone."""
    new = new_name.strip()
    if new.lower().endswith(".pptx"):
        new = new[:-5].strip()
    old = deck.name
    if not new or new == old:
        return deck
    if re.search(r'[\\/:*?"<>|]', new) or new.startswith(".") or len(new) > 120:
        raise RenameError("名稱不能有 / \\ : * ? \" < > |，也不能以 . 開頭")
    if new.endswith((LATEST, OLD_LATEST)):
        raise RenameError(f"名稱不能以 {LATEST} 結尾")
    state = deck.state
    working, source = deck.working, Path(state["source"])
    here = working.parent
    suffix = working.stem[len(old):]                                  # _latest, _edit, or nothing
    new_working = here / f"{new}{suffix}.pptx"
    new_source = new_working if source == working else source.with_name(f"{new}.pptx")
    moves = []                                                        # (from, to), in order
    if source != working and source.exists():
        moves.append((source, new_source))
    moves.append((working, new_working))
    records = here / NOTES / old
    if records.is_dir():
        moves.append((records, here / NOTES / new))
    # Earlier versions belong to the presentation by their name (<name>_<time>_v<n>.pptx, or the
    # older <name>_v<n>.pptx), whichever record lists them, so every one of them is renamed.
    renamed = {}
    version = re.compile(re.escape(old) + r"(_(?:\d{8}-\d{4}_)?v\d+\.pptx)")
    if deck.history_dir.is_dir():
        for file in sorted(deck.history_dir.iterdir()):
            match = version.fullmatch(file.name)
            if match:
                renamed[file.name] = new + match.group(1)
                moves.append((file, deck.history_dir / renamed[file.name]))
    new_folder = workspace_for(new_working)
    moves.append((deck.folder, new_folder))
    taken = [to.name for frm, to in moves if to.exists() and frm.exists()]
    if taken:
        raise RenameError(f"已經有同名的檔案：{taken[0]}")
    done = []
    try:
        for frm, to in moves:
            if frm.exists():
                frm.rename(to)
                done.append((frm, to))
    except OSError as exc:
        for frm, to in reversed(done):
            to.rename(frm)
        raise RenameError(f"改名失敗：{exc}") from None
    renamed_deck = Deck(new_folder)
    state.update(source=str(new_source), working=str(new_working))
    for entry in state.get("history", []):
        entry["file"] = renamed.get(entry["file"], entry["file"])
    if state.get("round") and state["round"].get("file") in renamed:
        state["round"]["file"] = renamed[state["round"]["file"]]
    renamed_deck.save_state(state)
    write_json(ACTIVE, {"folder": str(new_folder)})
    return renamed_deck


def move_old_records(deck):
    """Earlier versions kept a deck's records in the annotator's own folder, shared by every deck.
    They belong with the presentation: move them there once."""
    profile = config.ROOT / "profile"
    moves = [(deck.folder / "memory.jsonl", deck.memory_path),
             (profile / "decks" / f"{deck.name}.md", deck.notes_dir / "notes.md")]
    for old, new in moves:
        if old.exists() and not new.exists():
            new.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(old), str(new))
    old_history = deck.folder / "history"
    if old_history.is_dir():
        state = deck.state
        renamed = {}
        for entry in state.get("history", []):
            old = old_history / entry["file"]
            if old.exists():
                new_name = f"{deck.name}_{entry['file']}"      # v0003.pptx -> 簡報_v0003.pptx
                deck.history_dir.mkdir(parents=True, exist_ok=True)
                shutil.move(str(old), str(deck.history_dir / new_name))
                renamed[entry["file"]] = new_name
                entry["file"] = new_name
        if state.get("round") and state["round"].get("file") in renamed:
            state["round"]["file"] = renamed[state["round"]["file"]]
        deck.save_state(state)
        shutil.rmtree(old_history, ignore_errors=True)
