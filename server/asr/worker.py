"""One speech model on the GPU, driven by server.py through its stdin and stdout.

    worker.py <qwen|breeze> <model directory>

Protocol: after loading, one line {"ready": true}. Then for each request a line
{"n": <bytes>, "hint": "..."} followed by n bytes of 16 kHz mono 16-bit WAV; the answer is one
line {"text": ..., "language": ...} or {"error": ...}. server.py picks the GPU with
CUDA_VISIBLE_DEVICES, so the model is always on "cuda:0" here.
"""
import io
import json
import os
import sys
import wave

# Libraries print to stdout; keep the protocol on a private copy of it and send theirs to the log.
PROTOCOL = os.fdopen(os.dup(1), "wb")
os.dup2(2, 1)
sys.stdout = sys.stderr

import numpy as np  # noqa: E402
import torch  # noqa: E402

RATE = 16000
DEVICE = "cuda:0"


def read_wav(data):
    with wave.open(io.BytesIO(data)) as w:
        pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16)
    return pcm.astype(np.float32) / 32768.0


def load_qwen(model_dir):
    """Qwen3-ASR-1.7B in the format transformers reads directly (Qwen/Qwen3-ASR-1.7B-hf).

    It writes Simplified Chinese; asking it for Traditional is unreliable and changes the
    words, so the script is converted afterwards (characters only, the vocabulary is left as
    spoken). The hint is not passed on: this model treats context as free text and may copy
    it into the transcript.
    """
    from opencc import OpenCC
    from transformers import AutoModelForMultimodalLM, AutoProcessor
    to_traditional = OpenCC("s2tw")
    processor = AutoProcessor.from_pretrained(model_dir)
    model = AutoModelForMultimodalLM.from_pretrained(model_dir, dtype=torch.bfloat16).to(DEVICE).eval()

    def transcribe(audio, hint):
        inputs = processor.apply_transcription_request(audio).to(DEVICE, torch.bfloat16)
        with torch.inference_mode():
            output = model.generate(**inputs, max_new_tokens=2048, do_sample=False)
        answer = processor.decode(output[:, inputs["input_ids"].shape[1]:], return_format="parsed")[0]
        return to_traditional.convert(answer["transcription"].strip()), answer.get("language")
    return transcribe


def load_breeze(model_dir):
    """Breeze-ASR-25, run the same way as app/plugins/voice.py so every platform hears alike."""
    from transformers import WhisperForConditionalGeneration, WhisperProcessor
    processor = WhisperProcessor.from_pretrained(model_dir)
    model = WhisperForConditionalGeneration.from_pretrained(
        model_dir, dtype=torch.float16).to(DEVICE).eval()

    def transcribe(audio, hint):
        long_form = len(audio) > 30 * RATE
        options = {"sampling_rate": RATE, "return_tensors": "pt", "return_attention_mask": True}
        if long_form:
            options.update(truncation=False, padding="longest")
        inputs = processor(audio, **options)
        kwargs = {"language": "zh", "task": "transcribe",
                  "attention_mask": inputs.attention_mask.to(DEVICE)}
        if long_form:
            kwargs["return_timestamps"] = True
        if hint:
            kwargs["prompt_ids"] = processor.get_prompt_ids(hint, return_tensors="pt").to(DEVICE)
        with torch.inference_mode():
            output = model.generate(inputs.input_features.to(DEVICE, torch.float16), **kwargs)
        text = processor.batch_decode(output, skip_special_tokens=True)[0].strip()
        if hint and text.startswith(hint.strip()):
            text = text[len(hint.strip()):].strip()
        return text, "Chinese"
    return transcribe


def send(message):
    PROTOCOL.write(json.dumps(message, ensure_ascii=False).encode() + b"\n")
    PROTOCOL.flush()


def main():
    name, model_dir = sys.argv[1], sys.argv[2]
    transcribe = {"qwen": load_qwen, "breeze": load_breeze}[name](model_dir)
    send({"ready": True})
    stdin = sys.stdin.buffer
    while True:
        line = stdin.readline()
        if not line:
            return                          # server.py closed the pipe
        request = json.loads(line)
        data = stdin.read(request["n"])
        try:
            audio = read_wav(data)
            # Speech models invent sentences when given silence.
            if len(audio) < RATE // 4 or np.abs(audio).max() < 0.01:
                send({"text": "", "language": None})
                continue
            text, language = transcribe(audio, request.get("hint", ""))
            send({"text": text, "language": language})
        except Exception as e:              # one bad recording must not take the model down
            print(f"worker error: {e!r}", file=sys.stderr, flush=True)
            send({"error": "辨識失敗，請再試一次。"})
            if isinstance(e, torch.cuda.OutOfMemoryError):
                return                      # let server.py start a fresh worker


if __name__ == "__main__":
    main()
