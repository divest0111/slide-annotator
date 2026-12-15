"""Shared speech-to-text service for slide-annotator (the part that listens on the network).

Standard library only. It checks the access key, limits how often a client may call, and
hands the audio to one worker process per model (worker.py), which holds the model on the GPU.

- A worker is started the first time its model is asked for (or warmed up) and is killed after
  SEDA_ASR_IDLE_SECONDS without use, which gives all of its GPU memory back.
- Audio is kept in memory only. The log has one line per request: client address, model,
  length of the audio and time taken. Transcripts are never logged.

Endpoints (all but /health need "Authorization: Bearer <key>"):
  GET  /health                     -> {"ok": true}
  GET  /v1/status                  -> state of each model
  POST /v1/warmup?model=qwen       -> start loading the model, returns at once
  POST /v1/transcribe?model=qwen   -> body: 16 kHz mono 16-bit WAV; optional header
                                      X-Hint: percent-encoded terms that may be spoken
"""
import collections
import hmac
import io
import json
import os
import signal
import subprocess
import sys
import threading
import time
import urllib.parse
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(os.environ.get("SEDA_ASR_ROOT", "/opt/seda-asr"))
BIND = os.environ.get("SEDA_ASR_BIND", "127.0.0.1")
PORT = int(os.environ.get("SEDA_ASR_PORT", "8642"))
KEYS_FILE = Path(os.environ.get("SEDA_ASR_KEYS", ROOT / "etc" / "keys"))
IDLE_SECONDS = int(os.environ.get("SEDA_ASR_IDLE_SECONDS", "1800"))
DEFAULT_MODEL = os.environ.get("SEDA_ASR_DEFAULT_MODEL", "qwen")
# Reverse proxies whose X-Real-IP header is believed (the lab web server).
TRUSTED_PROXIES = set(filter(None, os.environ.get("SEDA_ASR_TRUSTED_PROXIES", "").split(",")))
PRELOAD = os.environ.get("SEDA_ASR_PRELOAD", "1") == "1"

RATE = 16000
MAX_SECONDS = 180                       # one recording
MAX_BODY = RATE * 2 * MAX_SECONDS + 4096
REQUESTS_PER_MINUTE = 30                # per client address
BAD_KEYS_PER_10_MIN = 10                # per client address, then it is locked out for the rest
LOAD_TIMEOUT = 300                      # seconds for a model to load
TRANSCRIBE_TIMEOUT = 180

# need_mb: free GPU memory required to start the worker (the model plus working room).
MODELS = {
    "qwen": {"dir": ROOT / "models" / "qwen", "need_mb": 8000},
    "breeze": {"dir": ROOT / "models" / "breeze", "need_mb": 6500},
}


def log(*parts):
    print(*parts, flush=True)


class Busy(Exception):
    """The GPUs have no room for the model right now."""


def pick_gpu(need_mb):
    """The GPU with the most free memory; other people's jobs share these cards."""
    done = subprocess.run(["nvidia-smi", "--query-gpu=index,memory.free", "--format=csv,noheader,nounits"],
                          capture_output=True, text=True, timeout=20)
    free = [tuple(int(x) for x in line.split(",")) for line in done.stdout.splitlines() if line.strip()]
    if not free:
        raise Busy("找不到 GPU。")
    index, mb = max(free, key=lambda g: g[1])
    if mb < need_mb:
        raise Busy(f"GPU 目前被其他工作佔用（最空的一張只剩 {mb} MiB，需要 {need_mb} MiB），請稍後再試。")
    return index


class Worker:
    """One model in its own process. Killing the process is the only way to free all its GPU memory."""

    def __init__(self, name):
        self.name = name
        self.lock = threading.Lock()        # one request, load or stop at a time
        self.proc = None
        self.state = "stopped"              # stopped | loading | ready
        self.gpu = None
        self.load_seconds = None
        self.last_used = 0.0

    def alive(self):
        return self.proc is not None and self.proc.poll() is None

    def _kill_after(self, seconds):
        timer = threading.Timer(seconds, lambda p=self.proc: p.poll() is None and p.kill())
        timer.daemon = True
        timer.start()
        return timer

    def _start(self):
        spec = MODELS[self.name]
        self.gpu = pick_gpu(spec["need_mb"])
        self.state = "loading"
        started = time.time()
        self.proc = subprocess.Popen(
            [sys.executable, str(Path(__file__).with_name("worker.py")), self.name, str(spec["dir"])],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            env=dict(os.environ, CUDA_VISIBLE_DEVICES=str(self.gpu)))
        timer = self._kill_after(LOAD_TIMEOUT)
        line = self.proc.stdout.readline()
        timer.cancel()
        if not line or not json.loads(line).get("ready"):
            self._stop()
            raise RuntimeError(f"模型 {self.name} 載入失敗。")
        self.load_seconds = round(time.time() - started, 1)
        self.state = "ready"
        self.last_used = time.time()
        log(f"worker {self.name}: ready on GPU {self.gpu} after {self.load_seconds}s")

    def _stop(self):
        if self.proc is not None:
            if self.proc.poll() is None:
                self.proc.terminate()
                try:
                    self.proc.wait(10)
                except subprocess.TimeoutExpired:
                    self.proc.kill()
            for pipe in (self.proc.stdin, self.proc.stdout):
                try:
                    pipe.close()
                except OSError:
                    pass
        self.proc = None
        self.state = "stopped"
        self.gpu = None

    def warm(self):
        """Load the model if it is not loaded. Returns the seconds it took, or 0."""
        with self.lock:
            if self.alive():
                self.last_used = time.time()
                return 0
            self._stop()
            self._start()
            return self.load_seconds

    def transcribe(self, wav, hint):
        with self.lock:
            loaded = 0
            if not self.alive():
                self._stop()
                self._start()
                loaded = self.load_seconds
            header = json.dumps({"n": len(wav), "hint": hint}).encode() + b"\n"
            timer = self._kill_after(TRANSCRIBE_TIMEOUT)
            try:
                self.proc.stdin.write(header + wav)
                self.proc.stdin.flush()
                line = self.proc.stdout.readline()
            except OSError:
                line = b""
            timer.cancel()
            if not line:
                self._stop()
                raise RuntimeError(f"模型 {self.name} 沒有回應，已重新啟動，請再試一次。")
            self.last_used = time.time()
            reply = json.loads(line)
            if "error" in reply:
                raise RuntimeError(reply["error"])
            reply["load_seconds"] = loaded
            return reply

    def stop_if_idle(self):
        if self.alive() and time.time() - self.last_used > IDLE_SECONDS and self.lock.acquire(blocking=False):
            try:
                if self.alive() and time.time() - self.last_used > IDLE_SECONDS:
                    self._stop()
                    log(f"worker {self.name}: stopped after {IDLE_SECONDS}s idle, GPU memory released")
            finally:
                self.lock.release()

    def stop(self):
        with self.lock:
            self._stop()


WORKERS = {name: Worker(name) for name in MODELS}


def reaper():
    while True:
        time.sleep(30)
        for worker in WORKERS.values():
            worker.stop_if_idle()


def preload():
    """Read the model files once so that they sit in the page cache: a load from a cold disk
    takes most of a minute, from the cache a few seconds."""
    for spec in MODELS.values():
        for path in sorted(spec["dir"].rglob("*")):
            if path.is_file():
                try:
                    with open(path, "rb") as f:
                        while f.read(64 << 20):
                            pass
                except OSError:
                    pass
    log("model files are in the page cache")


# ---- access control ---------------------------------------------------------------

_keys = {"mtime": None, "values": []}
_calls = collections.defaultdict(collections.deque)      # client -> times of recent requests
_bad = collections.defaultdict(collections.deque)        # client -> times of recent wrong keys
_guard = threading.Lock()


def keys():
    try:
        mtime = KEYS_FILE.stat().st_mtime
        if mtime != _keys["mtime"]:
            lines = KEYS_FILE.read_text().splitlines()
            _keys.update(mtime=mtime, values=[s.strip() for s in lines if s.strip() and not s.startswith("#")])
    except OSError:
        _keys.update(mtime=None, values=[])
    return _keys["values"]


def key_ok(header):
    if not header.startswith("Bearer "):
        return False
    given = header[7:].strip().encode()
    return any(hmac.compare_digest(given, k.encode()) for k in keys())


def recent(history, client, window):
    """Drop entries older than the window; return how many are left."""
    now = time.time()
    q = history[client]
    while q and now - q[0] > window:
        q.popleft()
    return len(q)


# ---- HTTP -------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    server_version = "seda-asr"
    sys_version = ""
    timeout = 60                          # a client that stops sending is dropped

    def log_message(self, *args):
        pass

    def client(self):
        peer = self.client_address[0]
        if peer in TRUSTED_PROXIES and self.headers.get("X-Real-IP"):
            return self.headers["X-Real-IP"].strip()[:64]
        return peer

    def reply(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        """Check the key and the rate limits; answers the request itself when it refuses."""
        client = self.client()
        with _guard:
            if recent(_bad, client, 600) >= BAD_KEYS_PER_10_MIN:
                self.reply(429, {"error": "金鑰錯誤次數過多，請 10 分鐘後再試。"})
                return False
            if not key_ok(self.headers.get("Authorization", "")):
                _bad[client].append(time.time())
                log(f"{client} refused: wrong or missing key")
                self.reply(401, {"error": "金鑰不正確。"})
                return False
            if recent(_calls, client, 60) >= REQUESTS_PER_MINUTE:
                self.reply(429, {"error": "請求太頻繁，請稍後再試。"})
                return False
            _calls[client].append(time.time())
        return True

    def model(self, query):
        name = (query.get("model") or [DEFAULT_MODEL])[0]
        if name not in WORKERS:
            self.reply(400, {"error": f"沒有這個模型：{name}（可用：{'、'.join(WORKERS)}）"})
            return None
        return name

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        if url.path == "/health":
            return self.reply(200, {"ok": True})
        if url.path == "/v1/status":
            if not self.allowed():
                return
            now = time.time()
            return self.reply(200, {
                "default": DEFAULT_MODEL, "idle_seconds": IDLE_SECONDS, "max_seconds": MAX_SECONDS,
                "models": {n: {"state": w.state, "gpu": w.gpu, "load_seconds": w.load_seconds,
                               "idle_for": round(now - w.last_used) if w.alive() else None}
                           for n, w in WORKERS.items()}})
        self.reply(404, {"error": "not found"})

    def do_POST(self):
        url = urllib.parse.urlsplit(self.path)
        query = urllib.parse.parse_qs(url.query)
        if url.path not in ("/v1/warmup", "/v1/transcribe"):
            return self.reply(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length") or 0)     # a warm-up has no body
        except ValueError:
            return self.reply(400, {"error": "Content-Length 不正確。"})
        if length > MAX_BODY:
            return self.reply(413, {"error": f"錄音太長（上限 {MAX_SECONDS} 秒）。"})
        if not self.allowed():
            return
        name = self.model(query)
        if name is None:
            return
        body = self.rfile.read(length) if length else b""
        worker = WORKERS[name]
        if url.path == "/v1/warmup":
            if worker.state == "stopped":
                threading.Thread(target=self.warm, args=(worker,), daemon=True).start()
                return self.reply(202, {"model": name, "state": "loading"})
            if worker.state == "ready":
                worker.last_used = time.time()      # someone is about to speak: stay loaded
            return self.reply(200, {"model": name, "state": worker.state})
        try:
            with wave.open(io.BytesIO(body)) as w:
                if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (RATE, 1, 2):
                    raise ValueError
                seconds = w.getnframes() / RATE
        except (wave.Error, EOFError, ValueError):
            return self.reply(400, {"error": "需要 16 kHz、單聲道、16-bit 的 WAV。"})
        if seconds > MAX_SECONDS:
            return self.reply(413, {"error": f"錄音太長（上限 {MAX_SECONDS} 秒）。"})
        hint = urllib.parse.unquote(self.headers.get("X-Hint", ""))[:2000]
        started = time.time()
        try:
            result = worker.transcribe(body, hint)
        except Busy as e:
            log(f"{self.client()} {name} {seconds:.1f}s busy")
            return self.reply(503, {"error": str(e)})
        except Exception as e:
            log(f"{self.client()} {name} {seconds:.1f}s failed: {type(e).__name__}")
            return self.reply(500, {"error": str(e)})
        took = round(time.time() - started, 2)
        log(f"{self.client()} {name} {seconds:.1f}s audio in {took}s (load {result['load_seconds']}s)")
        self.reply(200, {"text": result["text"], "model": name, "language": result.get("language"),
                         "audio_seconds": round(seconds, 1), "seconds": took,
                         "load_seconds": result["load_seconds"]})

    @staticmethod
    def warm(worker):
        try:
            worker.warm()
        except Exception as e:
            log(f"worker {worker.name}: warm-up failed: {e}")


def main():
    if not keys():
        sys.exit(f"沒有金鑰：{KEYS_FILE} 是空的或讀不到。")
    server = ThreadingHTTPServer((BIND, PORT), Handler)
    server.daemon_threads = True

    def shutdown(*_):
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)
    threading.Thread(target=reaper, daemon=True).start()
    if PRELOAD:
        threading.Thread(target=preload, daemon=True).start()
    log(f"listening on {BIND}:{PORT}; models {', '.join(MODELS)}; idle unload after {IDLE_SECONDS}s")
    try:
        server.serve_forever()
    finally:
        for worker in WORKERS.values():
            worker.stop()
        log("stopped")


if __name__ == "__main__":
    main()
