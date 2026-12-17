"""Optional modules, loaded only if config.json enables them.

The annotator works with none of them. Each module is one file in this folder
and heavy imports happen inside it, so a machine that skipped a module never
needs that module's packages.
"""
import threading
import time
import traceback

from .. import config


class Plugins:
    def __init__(self, cfg):
        self.cfg = cfg
        self.voice = None
        self.recorder = None
        self.punctuator = None
        self.status = {
            name: "loading" if cfg[name]["enabled"] else "off"
            for name in ("voice", "punctuation")
        }
        self.lock = threading.Lock()
        self.waking = threading.Lock()

    def load_in_background(self):
        threading.Thread(target=self.load, daemon=True).start()

    def load(self):
        if self.status["punctuation"] == "loading":
            try:
                from .punctuation import Punctuator
                self.punctuator = Punctuator(config.resolve(self.cfg["punctuation"]["model"]))
                self.status["punctuation"] = "ready"
            except Exception:
                traceback.print_exc()
                self.status["punctuation"] = "error"
        if self.status["voice"] == "loading":
            try:
                from .recorder import Recorder
                self.recorder = Recorder()
                voice = self.cfg["voice"]
                if voice.get("url"):
                    from .remote_voice import RemoteVoice
                    self.voice = RemoteVoice(voice["url"], voice.get("key", ""), voice.get("model", ""))
                    self.connect_remote()
                else:
                    from .voice import VoiceEngine
                    self.voice = VoiceEngine(config.resolve(voice["model_dir"]), voice.get("dtype"))
                    self.status["voice"] = "ready"
            except Exception:
                traceback.print_exc()
                self.status["voice"] = "error"

    def connect_remote(self):
        """Wait for the speech server. While it cannot be reached the status is "offline" and the
        page offers the system's own dictation instead; the microphone button comes back by itself.
        A server that answers at once gets its model loaded: someone is using the app right now.
        One that only comes back later does not: by then nobody may be here, and the server unloads
        a model nobody uses to free the GPU. wake() loads it with the next thing the user does."""
        from .remote_voice import Unreachable
        waited = False
        while True:
            while not self.voice.reachable():
                self.status["voice"] = "offline"
                waited = True
                time.sleep(30)
            try:
                self.voice.check()
                if waited:
                    self.status["voice"] = "ready"
                    return
                return self.load_remote_model()
            except Unreachable:
                continue
            except RuntimeError as error:
                print(f"語音伺服器拒絕連線：{error}（檢查 config.json 的 voice.key 和 voice.model）", flush=True)
                self.status["voice"] = "error"
                return

    def load_remote_model(self):
        """Have the server load the model and wait until it is on the GPU. Until then the
        status is "loading": the page says so and greys out the microphone button."""
        self.status["voice"] = "loading"
        started = time.time()
        while time.time() - started < 300:
            if self.voice.warm() == "ready":
                self.status["voice"] = "ready"
                return
            time.sleep(3 if time.time() - started < 45 else 10)
        print("語音伺服器 5 分鐘內沒有把模型載入完成（GPU 可能被其他工作佔滿）。", flush=True)
        self.status["voice"] = "error"

    def wake(self):
        """The user is doing something in the page. Keeps a remote model loaded, and loads it
        again when the server had unloaded it for being idle."""
        if not hasattr(self.voice, "warm") or self.status["voice"] not in ("ready", "error"):
            return
        if not self.waking.acquire(blocking=False):
            return

        def run():
            from .remote_voice import Unreachable
            try:
                if self.voice.warm() == "ready":
                    self.status["voice"] = "ready"
                else:
                    self.load_remote_model()
            except Unreachable:
                self.connect_remote()
            finally:
                self.waking.release()
        threading.Thread(target=run, daemon=True).start()

    def start_recording(self):
        if self.status["voice"] != "ready":
            raise RuntimeError("語音模組還沒準備好")
        self.recorder.start()
        self.wake()         # a remote model that was unloaded reloads while the user speaks

    def stop_recording(self, hint=""):
        """Stop the microphone and return the transcript."""
        if self.recorder is None:
            raise RuntimeError("語音模組還沒準備好")
        return self.transcribe(self.recorder.stop(), hint)

    def cancel_recording(self):
        if self.recorder is not None:
            self.recorder.cancel()

    def transcribe(self, wav_bytes, hint=""):
        if self.voice is None:
            raise RuntimeError("語音模組還沒準備好")
        try:
            with self.lock:
                text = self.voice.transcribe(wav_bytes, hint)
        except Exception as error:
            if type(error).__name__ == "Unreachable" and self.status["voice"] == "ready":
                self.status["voice"] = "offline"
                threading.Thread(target=self.connect_remote, daemon=True).start()
            raise
        if text and self.punctuator is not None and not getattr(self.voice, "punctuated", False):
            text = self.punctuator.add(text)
        return text
