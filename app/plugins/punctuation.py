"""Add punctuation to unpunctuated Chinese/English text. Runs on the CPU."""
import re

import sherpa_onnx

MARKS = "，。！？、；：,.!?;:"
SENTENCE_MARKS = "，。！？"


def transfer(original, punctuated):
    """Keep the original characters and spacing; copy over only the punctuation."""
    marks, count = {}, 0
    for char in punctuated:
        if char in MARKS:
            marks[count] = marks.get(count, "") + char
        elif not char.isspace():
            count += 1
    if count != sum(1 for c in original if not c.isspace() and c not in MARKS):
        return punctuated
    out, seen = [], 0
    for char in original:
        if char in MARKS:
            out.append(char)
            continue
        out.append(char)
        if not char.isspace():
            seen += 1
            out.append(marks.get(seen, ""))
    return re.sub(r"([，。！？、；：])\s+", r"\1", "".join(out))


class Punctuator:
    def __init__(self, model_path):
        settings = sherpa_onnx.OfflinePunctuationConfig(
            model=sherpa_onnx.OfflinePunctuationModelConfig(
                ct_transformer=str(model_path), num_threads=2))
        self.engine = sherpa_onnx.OfflinePunctuation(settings)

    def add(self, text):
        if any(mark in text for mark in SENTENCE_MARKS):
            return text      # the speech model already punctuated it
        return transfer(text, self.engine.add_punctuation(text))
