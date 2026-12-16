"""Speech to text with a local Whisper-family model (Breeze ASR 25 by default)."""
import io
import os
import sys
import wave

import numpy as np

if sys.platform == "win32":
    # PyTorch needs a newer Visual C++ runtime than many PCs have (without it: "Error loading
    # shm.dll or one of its dependencies"). requirements/voice.txt installs one into this Python
    # (the msvc-runtime package); Windows looks there only when told to.
    _runtime = os.add_dll_directory(sys.prefix)

import torch
from transformers import WhisperForConditionalGeneration, WhisperProcessor

RATE = 16000


def read_wav(data):
    """The web page sends 16 kHz mono 16-bit WAV, so no ffmpeg is needed."""
    with wave.open(io.BytesIO(data)) as w:
        if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (RATE, 1, 2):
            raise ValueError("expected 16 kHz mono 16-bit WAV")
        pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
    return pcm.astype(np.float32) / 32768.0


def pick_device(dtype_name=None):
    """NVIDIA GPU, else Apple silicon (MPS), else CPU.

    float16 on CUDA. On MPS the default is float32 until float16 is measured to give the
    same transcripts; config.json "voice": {"dtype": "float16"} overrides it.
    """
    if torch.cuda.is_available():
        device, dtype = "cuda", torch.float16
    elif torch.backends.mps.is_available():
        device, dtype = "mps", torch.float32
    else:
        device, dtype = "cpu", torch.float32
    if dtype_name:
        dtype = getattr(torch, dtype_name)
    return device, dtype


class VoiceEngine:
    def __init__(self, model_dir, dtype_name=None):
        self.device, self.dtype = pick_device(dtype_name)
        self.processor = WhisperProcessor.from_pretrained(model_dir)
        self.model = WhisperForConditionalGeneration.from_pretrained(
            model_dir, torch_dtype=self.dtype).to(self.device).eval()

    def transcribe(self, wav_bytes, hint=""):
        audio = read_wav(wav_bytes)
        # Whisper invents sentences when given silence.
        if len(audio) < RATE // 4 or np.abs(audio).max() < 0.01:
            return ""
        long_form = len(audio) > 30 * RATE
        options = {"sampling_rate": RATE, "return_tensors": "pt", "return_attention_mask": True}
        if long_form:
            options.update(truncation=False, padding="longest")
        inputs = self.processor(audio, **options)
        kwargs = {
            "language": "zh",
            "task": "transcribe",
            "attention_mask": inputs.attention_mask.to(self.device),
        }
        if long_form:
            kwargs["return_timestamps"] = True
        if hint:
            # English terms from the current slide, so they are more likely to be heard right.
            kwargs["prompt_ids"] = self.processor.get_prompt_ids(
                hint, return_tensors="pt").to(self.device)
        with torch.inference_mode():
            output = self.model.generate(
                inputs.input_features.to(self.device, self.dtype), **kwargs)
        text = self.processor.batch_decode(output, skip_special_tokens=True)[0].strip()
        if hint and text.startswith(hint.strip()):
            text = text[len(hint.strip()):].strip()
        return text
