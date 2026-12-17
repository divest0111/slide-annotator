"""The annotator inside the desktop app: the page's requests come over a pipe from Electron, so no
port is opened and there is no web server. What the requests do is in app.api.

Electron (desktop/main.js) starts   python -m app.bridge [--launch] [--auto [--auto-model M]]
and writes one JSON line per request:
    {"id": 7, "method": "GET", "path": "/api/state", "query": "", "body": "<base64>"}
It reads one JSON line back per request, in any order (a render can take a while; other
requests do not wait for it):
    {"id": 7, "status": 200, "type": "application/json", "body": "<base64>"}
or, for slide images and the page's own files, the file's path, which Electron reads itself:
    {"id": 7, "status": 200, "type": "image/png", "file": "/abs/path/slide_003.png"}
The first line it writes is {"ready": true}. The pipe closing (the app quit) ends it.
Everything else this program prints goes to stderr, so the pipe carries only answers.
"""
import argparse
import base64
import json
import os
import signal
import sys
import threading

from . import api, config

RUNNING = config.WORKSPACE / "desktop.json"     # the desktop app is open (app.doctor server reads it)


def main():
    # stdout is the answer pipe: keep it for answers alone; every print (ours, PowerPoint's
    # progress, child processes) goes to stderr instead.
    answers = os.fdopen(os.dup(1), "w", encoding="utf-8", buffering=1)
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))     # so the marker below is removed

    parser = argparse.ArgumentParser()
    parser.add_argument("--launch", action="store_true", help="the app has just been opened: start with no deck open")
    parser.add_argument("--auto", action="store_true", help="run Claude Code for every submission")
    parser.add_argument("--auto-model", help="model for --auto, e.g. sonnet")
    args = parser.parse_args()
    api.start(None, args.auto, args.auto_model, launch=args.launch)

    lock = threading.Lock()

    def send(message):
        with lock:
            answers.write(json.dumps(message, ensure_ascii=False) + "\n")
            answers.flush()

    def serve(request):
        reply = api.handle(request.get("method", "GET"), request.get("path", "/"), request.get("query", ""),
                           base64.b64decode(request.get("body") or ""))
        message = {"id": request.get("id"), "status": reply.status, "type": reply.type}
        if reply.file:
            message["file"] = str(reply.file)
        else:
            message["body"] = base64.b64encode(reply.body).decode("ascii")
        send(message)

    RUNNING.write_text(json.dumps({"pid": os.getpid()}), encoding="utf-8")
    try:
        send({"ready": True})
        for line in sys.stdin:
            try:
                request = json.loads(line)
            except ValueError:
                continue
            threading.Thread(target=serve, args=(request,), daemon=True).start()
    finally:
        RUNNING.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
