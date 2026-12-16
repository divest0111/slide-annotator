"""What the annotator page can ask for.

The page asks with plain web requests (GET /api/state, POST /api/submit, an image /img/3 ...),
but no web server answers them: the desktop app passes each one over a pipe to app.bridge, which
calls handle() here. The page's own files and the slide images come back as file paths.
"""
import json
import re
import subprocess
import sys
import threading
import time
import traceback
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import parse_qs

from . import config, edit, profile, structure
from .deck import RenameError, active_deck, close_deck, open_deck, rename_deck
from .plugins import Plugins
from .wait import CLOSED, HEARTBEAT

WEB = Path(__file__).with_name("web")
STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/base.css": ("base.css", "text/css; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/icons.js": ("icons.js", "text/javascript; charset=utf-8"),
    "/glass.css": ("glass.css", "text/css; charset=utf-8"),
    "/glass.js": ("glass.js", "text/javascript; charset=utf-8"),
    "/kit.js": ("kit.js", "text/javascript; charset=utf-8"),
}
JSON_TYPE = "application/json; charset=utf-8"
PICK_SCRIPT = Path(__file__).with_name("pick.ps1")
deck_lock = threading.Lock()
STRUCTURE_CACHE = {}      # parts/sections of the open deck, rebuilt when the version changes
plugins = None
stopping = threading.Event()      # set by POST /api/shutdown; the carrier then ends


@dataclass
class Reply:
    """An answer: bytes to send, or a file to send as it is (images, the page's own files)."""
    status: int = 200
    type: str = JSON_TYPE
    body: bytes = b""
    file: Path = None


def answer(data, status=200):
    return Reply(status, JSON_TYPE, json.dumps(data, ensure_ascii=False).encode("utf-8"))


def start(deck=None, auto=False, auto_model=None, auto_budget=None, launch=False):
    """Once, before the first request: the deck to open, speech, and auto mode.
    launch: the app has just been opened, so no deck is open until the user picks one."""
    global plugins
    cfg = config.load()
    config.WORKSPACE.mkdir(exist_ok=True)
    CLOSED.unlink(missing_ok=True)
    if launch:
        close_deck()
    if deck:
        open_deck(deck)
    plugins = Plugins(cfg)
    plugins.load_in_background()
    if auto:
        from . import auto as auto_mode
        threading.Thread(target=auto_mode.run, daemon=True, kwargs={
            "model": auto_model, "budget": auto_budget or auto_mode.DEFAULT_BUDGET}).start()


def listening():
    try:
        return time.time() - float(HEARTBEAT.read_text()) < 5
    except (OSError, ValueError):
        return False


def structure_stamp(deck):
    """Changes when Claude saves an outline for the deck, so the page reloads it."""
    path = deck.folder / structure.CACHE_NAME
    return path.stat().st_mtime if path.exists() else 0


def current_state():
    state = {"deck": None, "features": plugins.status, "listening": listening(),
             "platform": sys.platform, "appName": config.APP, "appTitle": config.TITLE,
             "root": str(config.ROOT)}
    deck = active_deck()
    if deck is None:
        return state
    saved, geometry = deck.state, deck.geometry
    statuses = [sub["status"] for _, sub in deck.submissions()]
    state.update(
        deck=deck.working.name,
        name=deck.name,                     # the presentation's own name (no _latest), for renaming
        source=deck.state.get("source"),
        version=saved["version"],
        count=geometry.get("count", 0),
        width=geometry.get("width"),
        height=geometry.get("height"),
        changed=saved.get("changed", []),
        reply=saved.get("reply", ""),
        changes=saved.get("changes", []),
        structureStamp=structure_stamp(deck),
        canRevert=bool(saved.get("history")),
        pending=statuses.count("new"),
        inProgress=statuses.count("read"),
        stale=deck.externally_modified(),
    )
    return state


def recent_decks(limit=8):
    """Decks opened before, newest first, so they can be reopened with one click."""
    found = []
    for state_file in config.WORKSPACE.glob("*/state.json"):
        try:
            info = json.loads(state_file.read_text(encoding="utf-8-sig"))
            source = Path(info["source"])
            if source.is_file():
                used = state_file.stat().st_mtime
                found.append((used, {"name": source.stem, "path": str(source), "used": used}))
        except (OSError, ValueError, KeyError):
            continue
    found.sort(key=lambda item: item[0], reverse=True)
    return [entry for _, entry in found[:limit]]


PICK_MAC = """
activate
set chosen to choose file with prompt "選擇要精修的簡報（.pptx）" ¬
    of type {"org.openxmlformats.presentationml.presentation", "pptx"}
return POSIX path of chosen
"""


def pick_file():
    """Show the system file dialog on this machine. Returns the chosen path, or '' if cancelled."""
    if sys.platform == "darwin":
        # Cancelling makes osascript fail (error -128) with nothing on stdout.
        proc = subprocess.run(["osascript", "-e", PICK_MAC], capture_output=True, timeout=600)
    else:
        # The title is passed in: the script itself has to stay ASCII (see pick.ps1).
        proc = subprocess.run(["powershell.exe", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass",
                               "-File", str(PICK_SCRIPT), "-Title", "選擇要精修的簡報（.pptx）"],
                              capture_output=True, timeout=600)
    return proc.stdout.decode("utf-8", errors="replace").strip()


def slide_hint(deck, n):
    """English words on the slide, passed to the speech model as vocabulary."""
    slide = deck.geometry["slides"].get(str(n), {})
    text = " ".join(p["text"] for s in slide.get("shapes", []) for p in s["paras"])
    words = dict.fromkeys(re.findall(r"[A-Za-z][A-Za-z\-]{2,}", text))
    return ", ".join(list(words)[:25])


def handle(method, path, query="", body=b""):
    """One request from the page. Never raises: errors come back as an answer."""
    try:
        return (get if method == "GET" else post)(path, query, body)
    except (edit.EditError, RenameError) as exc:
        return answer({"error": str(exc)}, 400)
    except Exception as exc:
        traceback.print_exc()
        return answer({"error": str(exc), "settings": getattr(exc, "settings", None)}, 500)


def get(path, query, body):
    if path in STATIC:
        name, content_type = STATIC[path]
        return Reply(type=content_type, file=WEB / name)
    if path == "/api/state":
        return answer(current_state())
    if path == "/api/recent":
        return answer({"decks": recent_decks()})
    if path == "/api/structure":
        deck = active_deck()
        if deck is None:
            return answer({"parts": []})
        key = (str(deck.working), deck.state.get("version"), structure_stamp(deck))
        if STRUCTURE_CACHE.get("key") != key:
            try:
                STRUCTURE_CACHE.update(key=key, data=structure.structure(deck.working, deck.folder))
            except Exception as exc:       # a damaged or locked file should not break the page
                traceback.print_exc()
                return answer({"parts": [], "error": str(exc)})
        return answer(STRUCTURE_CACHE["data"])
    match = re.fullmatch(r"/(api/slide|img|prev)/(\d+)", path)
    deck = active_deck()
    if not match or deck is None:
        return answer({"error": "not found"}, 404)
    kind, n = match.group(1), int(match.group(2))
    if kind == "api/slide":
        slide = deck.geometry["slides"].get(str(n))
        if slide is None:
            return answer({"error": "no such slide"}, 404)
        return answer({**slide, "hasPrev": deck.image(n, previous=True).exists()})
    image = deck.image(n, previous=kind == "prev")
    if not image.exists():
        return answer({"error": "no image"}, 404)
    return Reply(type="image/png", file=image)


def post(path, query, body):
    if path == "/api/shutdown":
        CLOSED.write_text(str(time.time()))     # tells app.wait to stop too
        plugins.cancel_recording()
        stopping.set()
        return answer({"ok": True})
    if path == "/api/pick":
        return answer({"path": pick_file()})
    if path == "/api/voice/wake":
        plugins.wake()
        return answer({"ok": True})
    if path == "/api/open":
        try:
            with deck_lock:
                deck = open_deck(json.loads(body)["path"].strip().strip('"'))
            CLOSED.unlink(missing_ok=True)      # opening a deck means the annotator is in use again
            return answer({"ok": True, "deck": deck.working.name})
        except (FileNotFoundError, KeyError, ValueError) as exc:
            return answer({"error": str(exc) or "請輸入 pptx 檔案的完整路徑"}, 400)
    deck = active_deck()
    if deck is None:
        return answer({"error": "還沒有開啟簡報"}, 400)
    if path == "/api/record/start":
        plugins.start_recording()
        return answer({"ok": True})
    if path == "/api/record/stop":
        n = int(parse_qs(query).get("slide", ["1"])[0])
        started = time.time()
        text = plugins.stop_recording(slide_hint(deck, n))
        return answer({"text": text, "seconds": round(time.time() - started, 1)})
    if path == "/api/record/cancel":
        plugins.cancel_recording()
        return answer({"ok": True})
    if path == "/api/structure/request":
        # The program found no outline: ask Claude to read the deck and write one.
        deck.add_submission([{"target": "structure", "slide": 0, "comment": "請整理這份簡報的章節"}])
        return answer({"listening": listening()})
    if path == "/api/submit":
        annotations = json.loads(body)["annotations"]
        if not annotations:
            return answer({"error": "沒有意見可以送出"}, 400)
        with deck_lock:     # what the user typed themselves is on record before Claude reads
            edit.settle(deck)
        number = deck.add_submission(annotations)
        profile.record_comments(deck, annotations)
        with deck_lock:     # the marks of the last edit are no longer needed on screen
            state = deck.state      # a new round starts with the next edit
            if state.get("changes") or state.get("round"):
                state["changes"], state["round"] = [], None
                deck.save_state(state)
        return answer({"id": number, "listening": listening()})
    if path == "/api/rename":
        with deck_lock:
            if any(edit.open_in_powerpoint(p) for p in (deck.working, Path(deck.state["source"]))):
                return answer({"error": "請先在 PowerPoint 關閉這份簡報，再改名"}, 400)
            renamed = rename_deck(deck, json.loads(body)["name"])
        return answer({"ok": True, "deck": renamed.working.name, "name": renamed.name})
    with deck_lock:
        if path == "/api/edit":
            edit.apply_ops(deck, json.loads(body)["ops"], "你的修改已儲存。", by=edit.USER)
        elif path == "/api/revert":
            edit.revert(deck)
        elif path == "/api/reload":
            edit.reload_external(deck)
            state = deck.state
            state.update(version=state["version"] + 1, changed=[], reply="", changes=[], round=None)
            deck.save_state(state)
        else:
            return answer({"error": "not found"}, 404)
        return answer({"ok": True, "version": deck.state["version"]})
