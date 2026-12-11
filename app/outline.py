"""Compact outline of the active deck, for planning a deck-wide change.

  python -m app.outline            every slide
  python -m app.outline 5 12       slides 5 to 12
  python -m app.outline --parts    parts and sections with their slide ranges

One block per slide: title, then the first-level lines and figure captions,
each cut short, so the whole deck fits in a few thousand tokens.
"""
import sys

from .deck import active_deck


def short(text, limit=90):
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit] + "…"


def outline(deck, first=1, last=None):
    slides = deck.geometry["slides"]
    last = last or deck.geometry.get("count", len(slides))
    out = []
    for n in range(first, last + 1):
        slide = slides.get(str(n))
        if not slide:
            continue
        shapes = sorted(slide["shapes"], key=lambda s: (s["box"][1], s["box"][0]))
        texts = [p["text"].strip() for s in shapes for p in s["paras"]
                 if p["text"].strip() and not p["text"].strip().isdigit()]   # skip slide numbers
        title = texts[0] if texts else "(no text)"
        kinds = sorted({s["kind"] for s in shapes if s["kind"] in ("picture", "table")})
        extra = f"  [{'、'.join(kinds)}]" if kinds else ""
        out.append(f"{n}. {short(title, 60)}{extra}")
        out += [f"   - {short(t)}" for t in texts[1:8]]
        if len(texts) > 8:
            out.append(f"   …（還有 {len(texts) - 8} 行）")
    return "\n".join(out)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    deck = active_deck()
    if deck is None:
        sys.exit("還沒有開啟簡報")
    if "--parts" in sys.argv:          # the part → section tree the annotator shows
        from .structure import structure
        for part in structure(deck.working)["parts"]:
            print(f"{part['name']}  [{part['range'][0]}–{part['range'][1]}]")
            for sec in part.get("children", []):
                print(f"   {sec['name']}  [{sec['range'][0]}–{sec['range'][1]}]")
        return
    args = [int(a) for a in sys.argv[1:3]]
    print(outline(deck, *args))


if __name__ == "__main__":
    main()
