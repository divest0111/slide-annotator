"""Record from this computer's default microphone.

Recording here instead of in the web page means it also works in browsers that
block microphone access, such as the side panel of the Claude desktop app.
The audio stays in memory and is thrown away after it is transcribed.
"""
import io
import threading
import wave

import numpy as np
import sounddevice as sd

RATE = 16000
MAX_SECONDS = 180     # the microphone is released even if nobody presses stop


class Recorder:
    def __init__(self):
        self.lock = threading.Lock()
        self.stream = None
        self.timer = None
        self.chunks = []
        self.active = False

    def start(self):
        with self.lock:
            self._close()
            # Re-scan devices so a headset plugged in or switched after startup is used.
            sd._terminate()
            sd._initialize()
            try:        # a desktop PC often has none: say so, not "Error querying device -1"
                sd.query_devices(kind="input")
            except (sd.PortAudioError, ValueError) as exc:
                raise RuntimeError("找不到麥克風：接上麥克風（或有麥克風的耳機）後再按一次") from exc
            chunks = []
            stream = sd.InputStream(
                samplerate=RATE, channels=1, dtype="int16",
                callback=lambda data, *_: chunks.append(data.copy()))
            stream.start()
            self.stream, self.chunks, self.active = stream, chunks, True
            self.timer = threading.Timer(MAX_SECONDS, self._expire, [stream])
            self.timer.daemon = True
            self.timer.start()

    def stop(self):
        """Release the microphone and return what was heard as a WAV file."""
        with self.lock:
            if not self.active:
                raise RuntimeError("目前沒有在錄音")
            self._close()
            chunks, self.chunks, self.active = self.chunks, [], False
        pcm = np.concatenate(chunks) if chunks else np.zeros((0, 1), dtype=np.int16)
        out = io.BytesIO()
        with wave.open(out, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(pcm.tobytes())
        return out.getvalue()

    def cancel(self):
        with self.lock:
            self._close()
            self.chunks, self.active = [], False

    def _expire(self, stream):
        with self.lock:
            if self.stream is stream:
                self._close()

    def _close(self):
        if self.timer:
            self.timer.cancel()
            self.timer = None
        if self.stream:
            self.stream.stop()
            self.stream.close()
            self.stream = None
