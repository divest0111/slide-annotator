"""Speech to text on a shared server (see server/asr) instead of on this computer.

For computers that cannot run a speech model themselves. The recording is still made here
(recorder.py); only the WAV is sent, over the URL in config.json, with the access key.
"""
import json
import urllib.error
import urllib.parse
import urllib.request


class Unreachable(RuntimeError):
    """No answer from the server (off the network, VPN down, server stopped)."""


class RemoteVoice:
    def __init__(self, url, key, model=""):
        self.url = url.rstrip("/")
        self.key = key
        self.model = model                      # "" lets the server use its default
        # Qwen (the server's default) writes punctuation itself; Breeze does not.
        self.punctuated = model != "breeze"

    def _call(self, path, data=None, headers=None, timeout=30):
        query = "?" + urllib.parse.urlencode({"model": self.model}) if self.model else ""
        request = urllib.request.Request(self.url + path + query, data=data,
                                         method="GET" if data is None else "POST")
        request.add_header("Authorization", "Bearer " + self.key)
        for name, value in (headers or {}).items():
            request.add_header(name, value)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            try:
                message = json.load(error)["error"]
            except (ValueError, KeyError, TypeError):
                message = f"語音伺服器回應 {error.code}"
            raise RuntimeError(message) from None
        except (urllib.error.URLError, OSError, ValueError):
            raise Unreachable("連不上語音伺服器") from None

    def reachable(self):
        try:
            return bool(self._call("/health", timeout=5).get("ok"))
        except RuntimeError:
            return False

    def check(self):
        """Raises RuntimeError with the server's message when the key or model is refused."""
        return self._call("/v1/status", timeout=10)

    def warm(self):
        """Ask the server to load the model (or to keep it loaded) and return where it is:
        "ready", "loading", or "stopped" when the server refused this time."""
        try:
            return self._call("/v1/warmup", data=b"", timeout=10).get("state", "loading")
        except Unreachable:
            raise
        except RuntimeError:
            return "stopped"

    def transcribe(self, wav_bytes, hint=""):
        headers = {"Content-Type": "audio/wav"}
        if hint:
            headers["X-Hint"] = urllib.parse.quote(hint[:600])
        # Long enough for a 3 minute recording plus a model that still has to load.
        return self._call("/v1/transcribe", data=wav_bytes, headers=headers, timeout=240)["text"]
