"""Optional modules, loaded only if config.json enables them.

The annotator works with none of them. Each module is one file in this folder
and heavy imports happen inside it, so a machine that skipped a module never
needs that module's packages.
"""
import threading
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
                from .voice import VoiceEngine
                self.recorder = Recorder()
                self.voice = VoiceEngine(config.resolve(self.cfg["voice"]["model_dir"]))
                self.status["voice"] = "ready"
            except Exception:
                traceback.print_exc()
                self.status["voice"] = "error"

    def start_recording(self):
        if self.status["voice"] != "ready":
            raise RuntimeError("語音模組還沒準備好")
        self.recorder.start()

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
        with self.lock:
            text = self.voice.transcribe(wav_bytes, hint)
        if text and self.punctuator is not None:
            text = self.punctuator.add(text)
        return text
