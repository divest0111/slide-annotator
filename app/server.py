"""Local web server for the annotator. Listens on 127.0.0.1 only.

  python -m app.server [--deck file.pptx] [--port 8765]
"""
import argparse
import json
import re
import sys
import threading
import time
import traceback
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from . import config, edit, profile, structure
from .deck import active_deck, open_deck
from .plugins import Plugins
from .wait import CLOSED, HEARTBEAT

WEB = Path(__file__).with_name("web")
STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
}
MAX_BODY = 40 * 1024 * 1024
deck_lock = threading.Lock()
STRUCTURE_CACHE = {}      # parts/sections of the open deck, rebuilt when the version changes
plugins = None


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
    state = {"deck": None, "features": plugins.status, "listening": listening()}
    deck = active_deck()
    if deck is None:
        return state
    saved, geometry = deck.state, deck.geometry
    statuses = [sub["status"] for _, sub in deck.submissions()]
    state.update(
        deck=deck.working.name,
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


def slide_hint(deck, n):
    """English words on the slide, passed to the speech model as vocabulary."""
    slide = deck.geometry["slides"].get(str(n), {})
    text = " ".join(p["text"] for s in slide.get("shapes", []) for p in s["paras"])
    words = dict.fromkeys(re.findall(r"[A-Za-z][A-Za-z\-]{2,}", text))
    return ", ".join(list(words)[:25])


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def local_request(self):
        # Rejects other websites that point a domain name at 127.0.0.1.
        return self.headers.get("Host", "").split(":")[0] in ("127.0.0.1", "localhost")

    def send_bytes(self, body, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, data, status=200):
        self.send_bytes(json.dumps(data, ensure_ascii=False).encode("utf-8"),
                        "application/json; charset=utf-8", status)

    def do_GET(self):
        if not self.local_request():
            return self.send_json({"error": "forbidden"}, 403)
        path = urlparse(self.path).path
        if path in STATIC:
            name, content_type = STATIC[path]
            return self.send_bytes((WEB / name).read_bytes(), content_type)
        if path == "/api/state":
            return self.send_json(current_state())
        if path == "/api/structure":
            deck = active_deck()
            if deck is None:
                return self.send_json({"parts": []})
            key = (str(deck.working), deck.state.get("version"), structure_stamp(deck))
            if STRUCTURE_CACHE.get("key") != key:
                try:
                    STRUCTURE_CACHE.update(key=key, data=structure.structure(deck.working, deck.folder))
                except Exception as exc:       # a damaged or locked file should not break the page
                    traceback.print_exc()
                    return self.send_json({"parts": [], "error": str(exc)})
            return self.send_json(STRUCTURE_CACHE["data"])
        match = re.fullmatch(r"/(api/slide|img|prev)/(\d+)", path)
        deck = active_deck()
        if not match or deck is None:
            return self.send_json({"error": "not found"}, 404)
        kind, n = match.group(1), int(match.group(2))
        if kind == "api/slide":
            slide = deck.geometry["slides"].get(str(n))
            if slide is None:
                return self.send_json({"error": "no such slide"}, 404)
            return self.send_json({**slide, "hasPrev": deck.image(n, previous=True).exists()})
        image = deck.image(n, previous=kind == "prev")
        if not image.exists():
            return self.send_json({"error": "no image"}, 404)
        return self.send_bytes(image.read_bytes(), "image/png")

    def do_POST(self):
        # The custom header cannot be set cross-origin without a CORS preflight,
        # which this server never approves.
        if not self.local_request() or self.headers.get("X-Annotator") != "1":
            return self.send_json({"error": "forbidden"}, 403)
        length = int(self.headers.get("Content-Length", 0))
        if length > MAX_BODY:
            return self.send_json({"error": "檔案太大"}, 413)
        body = self.rfile.read(length)
        url = urlparse(self.path)
        if url.path == "/api/shutdown":
            CLOSED.write_text(str(time.time()))     # tells app.wait to stop too
            plugins.cancel_recording()
            self.send_json({"ok": True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        deck = active_deck()
        if deck is None:
            return self.send_json({"error": "還沒有開啟簡報"}, 400)
        try:
            if url.path == "/api/record/start":
                plugins.start_recording()
                return self.send_json({"ok": True})
            if url.path == "/api/record/stop":
                n = int(parse_qs(url.query).get("slide", ["1"])[0])
                started = time.time()
                text = plugins.stop_recording(slide_hint(deck, n))
                return self.send_json({"text": text, "seconds": round(time.time() - started, 1)})
            if url.path == "/api/record/cancel":
                plugins.cancel_recording()
                return self.send_json({"ok": True})
            if url.path == "/api/structure/request":
                # The program found no outline: ask Claude to read the deck and write one.
                deck.add_submission([{"target": "structure", "slide": 0, "comment": "請整理這份簡報的章節"}])
                return self.send_json({"listening": listening()})
            if url.path == "/api/submit":
                annotations = json.loads(body)["annotations"]
                if not annotations:
                    return self.send_json({"error": "沒有意見可以送出"}, 400)
                number = deck.add_submission(annotations)
                profile.record_comments(deck, annotations)
                with deck_lock:     # the marks of the last edit are no longer needed on screen
                    state = deck.state      # a new round starts with the next edit
                    if state.get("changes") or state.get("round"):
                        state["changes"], state["round"] = [], None
                        deck.save_state(state)
                return self.send_json({"id": number, "listening": listening()})
            with deck_lock:
                if url.path == "/api/edit":
                    edit.apply_ops(deck, json.loads(body)["ops"], "你的修改已儲存。", by_user=True)
                elif url.path == "/api/revert":
                    edit.revert(deck)
                elif url.path == "/api/reload":
                    edit.reload_external(deck)
                    state = deck.state
                    state.update(version=state["version"] + 1, changed=[], reply="", changes=[], round=None)
                    deck.save_state(state)
                else:
                    return self.send_json({"error": "not found"}, 404)
            return self.send_json({"ok": True})
        except edit.EditError as exc:
            return self.send_json({"error": str(exc)}, 400)
        except Exception as exc:
            traceback.print_exc()
            return self.send_json({"error": str(exc)}, 500)


def main():
    global plugins
    sys.stdout.reconfigure(encoding="utf-8")
    cfg = config.load()
    parser = argparse.ArgumentParser()
    parser.add_argument("--deck")
    parser.add_argument("--port", type=int, default=cfg["port"])
    parser.add_argument("--browser", action="store_true", help="open the page in the default browser")
    args = parser.parse_args()
    config.WORKSPACE.mkdir(exist_ok=True)
    CLOSED.unlink(missing_ok=True)
    if args.deck:
        open_deck(args.deck)
    plugins = Plugins(cfg)
    plugins.load_in_background()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"標註台：http://127.0.0.1:{args.port}", flush=True)
    if args.browser:
        webbrowser.open(f"http://127.0.0.1:{args.port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
