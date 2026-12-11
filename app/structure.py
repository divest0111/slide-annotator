"""The deck's outline as parts → sections → topics, so a deck-wide comment can
target "Algorithm › Track-aware Layer Reassignment" instead of page numbers.

Where the structure comes from, best first:
1. PowerPoint sections, if the file has them.
2. "Outline" slides: each part starts with one, the current part in black and the
   others grey; its indented items are that part's sections.
3. An outline Claude wrote for this deck (python -m app.structure set file.json),
   asked for from the annotator when 1 and 2 find nothing.
4. Otherwise: consecutive slides with the same title form one topic.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

from pptx import Presentation
from pptx.enum.dml import MSO_COLOR_TYPE, MSO_THEME_COLOR

from .deck import notes_text

OUTLINE_TITLES = re.compile(r"^(outline|agenda|contents|大綱|目錄)$", re.I)
P14_SECTION = "{http://schemas.microsoft.com/office/powerpoint/2010/main}section"
P14_SLD_ID = "{http://schemas.microsoft.com/office/powerpoint/2010/main}sldId"


ORDINALS = "一二三四五六七八九十"


def find_abbreviations(text):
    """'track assignment (ta)' in the deck → {'ta': 'track assignment'}."""
    found = {}
    for long, short in re.findall(r"((?:[a-z0-9]+ ){1,4})\(\s*([a-z]{2,6})\s*\)", text):
        words = long.split()[-len(short):]
        if len(words) == len(short) and all(w[0] == c for w, c in zip(words, short)):
            found.setdefault(short, " ".join(words))
    return found


def expand(key, abbreviations):
    return " ".join(abbreviations.get(w, w) for w in key.split())


def base_title(text):
    text = re.sub(r"\s*\((cont'?d|continued|續)\.?\)\s*$", "", text.strip(), flags=re.I)
    return text.strip()


def norm(text):
    return re.sub(r"[\s\-–—_:：&]+", " ", text.lower()).strip()


def title_of(slide):
    shape = title_shape(slide)
    return shape.text_frame.text.strip().split("\n")[0].strip() if shape is not None else ""


def title_shape(slide):
    """The title placeholder, or else the topmost short text box (some decks type titles by hand)."""
    shape = slide.shapes.title
    if shape is not None and shape.has_text_frame and shape.text_frame.text.strip():
        return shape
    boxes = [s for s in slide.shapes if s.has_text_frame and s.text_frame.text.strip()
             and len(s.text_frame.text.strip()) <= 80 and not s.text_frame.text.strip().isdigit()]
    boxes = [s for s in boxes if s.top is not None and s.top < (slide.part.package.presentation_part.presentation.slide_height or 0) * 0.25]
    return min(boxes, key=lambda s: (s.top, s.left)) if boxes else None


def is_grey(paragraph):
    """True when the text is greyed out, i.e. not the part this outline slide is about."""
    for run in paragraph.runs:
        color = run.font.color
        try:
            if color is None or color.type is None:
                continue
            if color.type == MSO_COLOR_TYPE.RGB:
                r, g, b = color.rgb[0], color.rgb[1], color.rgb[2]
                return abs(r - g) < 16 and abs(g - b) < 16 and r > 140
            if color.type == MSO_COLOR_TYPE.SCHEME:
                # Theme colours: "background darkened" or "text lightened" both read as grey.
                light = color.theme_color in (MSO_THEME_COLOR.BACKGROUND_1, MSO_THEME_COLOR.LIGHT_1)
                dark = color.theme_color in (MSO_THEME_COLOR.TEXT_1, MSO_THEME_COLOR.DARK_1)
                shade = color.brightness or 0
                return (light and shade < 0) or (dark and shade > 0.25)
        except (AttributeError, TypeError, ValueError):
            pass
    return False


def outline_items(slide):
    """[(level, text, grey)] of an outline slide's list."""
    items = []
    title = title_shape(slide)
    for shape in slide.shapes:
        if shape == title or not shape.has_text_frame:
            continue
        for p in shape.text_frame.paragraphs:
            text = p.text.strip()
            if text and not text.isdigit() and text != "#" and not OUTLINE_TITLES.match(text):
                items.append((p.level, text, is_grey(p)))
    return items


def topics(titles, first, last):
    """Consecutive slides with the same base title, inside first..last."""
    out = []
    for n in range(first, last + 1):
        name = base_title(titles[n - 1]) or f"第 {n} 頁"
        if out and out[-1]["name"] == name:
            out[-1]["range"][1] = n
        else:
            out.append({"name": name, "range": [n, n]})
    return out


def from_sections(presentation, titles):
    ids = [s.slide_id for s in presentation.slides]
    parts = []
    for section in presentation.part._element.iter(P14_SECTION):
        slides = [ids.index(int(e.get("id"))) + 1 for e in section.iter(P14_SLD_ID) if int(e.get("id")) in ids]
        if slides:
            a, b = min(slides), max(slides)
            parts.append({"name": section.get("name"), "range": [a, b], "children": topics(titles, a, b)})
    # PowerPoint's single "Default Section" says nothing about the structure.
    return parts if len(parts) >= 2 else []


def from_outline_slides(slides, titles):
    count = len(slides)
    marks = [n for n, t in enumerate(titles, 1) if OUTLINE_TITLES.match(t.strip())]
    # One entry per outline slide: which part (and, in some decks, which section) it opens.
    blocks = []
    for i, n in enumerate(marks):
        items = outline_items(slides[n - 1])
        current = [it for it in items if it[0] == 0 and not it[2]]
        # The overview outline (nothing greyed) is not a part of its own.
        if len(current) != 1:
            continue
        end = (marks[i + 1] - 1) if i + 1 < len(marks) else count
        if n + 1 > end:
            continue
        at = items.index(current[0])
        children = []
        for level, text, grey in items[at + 1:]:
            if level == 0:
                break
            children.append((text, grey))
        # Some decks also grey the other sections, so the outline names the section it opens.
        live = [t for t, grey in children if not grey]
        section = live[0] if children and len(live) == 1 and len(children) > 1 else None
        blocks.append({"name": current[0][1].rstrip(":： "), "start": n, "end": end,
                       "names": [t for t, _ in children], "section": section})

    # Consecutive outline slides for the same part make one part.
    parts = []
    for block in blocks:
        if parts and parts[-1]["name"] == block["name"]:
            parts[-1]["blocks"].append(block)
            parts[-1]["range"][1] = block["end"]
        else:
            parts.append({"name": block["name"], "range": [block["start"], block["end"]], "blocks": [block]})
    for part in parts:
        group = part.pop("blocks")
        if any(b["section"] for b in group):
            # Each outline slide opens one section; a block without one (e.g. an overview) keeps its own titles.
            children = []
            for b in group:
                if b["section"]:
                    children.append({"name": b["section"], "range": [b["start"], b["end"]],
                                     "children": topics(titles, b["start"] + 1, b["end"])})
                else:
                    children += topics(titles, b["start"] + 1, b["end"])
            part["children"] = children
        else:
            first = group[0]
            part["children"] = sections(slides, titles, first["names"], first["start"] + 1, part["range"][1])
    # Slides before the first part and after the last (cover, Thanks) are left out on purpose.
    return parts


def sections(slides, titles, names, start, end):
    """Find where each named section starts: by title first, then by text or notes."""
    if not names:
        return topics(titles, start, end)
    texts = [norm(titles[n - 1] + " " + " ".join(
        sh.text_frame.text for sh in slides[n - 1].shapes if sh.has_text_frame) + " " + notes_text(slides[n - 1]))
        for n in range(1, len(slides) + 1)]
    abbreviations = find_abbreviations(" ".join(texts))
    # Sections other than an overview count as stages: 第一階段, 第二階段, …
    stage_names = [nm for nm in names if norm(nm) not in ("overview", "introduction", "summary")]
    # Each entry: [names sharing these slides, first slide]
    groups, lo = [], start
    for name in names:
        key = norm(name)
        variants = {key, expand(key, abbreviations), re.sub(r"\s+(problem|formulation)$", "", expand(key, abbreviations))}
        found = next((n for n in range(lo, end + 1) if norm(base_title(titles[n - 1])) == key), None)
        if found is None:
            found = next((n for n in range(lo, end + 1) if any(v and v in texts[n - 1] for v in variants)), None)
        if found is None and name in stage_names:
            marker = f"第{ORDINALS[stage_names.index(name)]}階段"
            found = next((n for n in range(lo, end + 1) if marker in notes_text(slides[n - 1])[:80]), None)
        if found is None:
            # Not found: it shares the slides of the section before it.
            if groups:
                groups[-1][0].append(name)
            else:
                groups.append([[name], start])
            continue
        groups.append([[name], found])
        lo = found + 1
    if groups and groups[0][1] > start:
        groups[0][1] = start            # slides before the first match belong to it
    out = []
    for i, (group, s) in enumerate(groups):
        e = (groups[i + 1][1] - 1) if i + 1 < len(groups) else end
        out.append({"name": " ＋ ".join(group), "range": [s, e], "children": topics(titles, s, e)})
    return out


CACHE_NAME = "structure_claude.json"   # parts written by Claude when the program finds none


def fingerprint(presentation):
    """Changes only when slides are added, removed or reordered, not when text is edited."""
    ids = ",".join(str(s.slide_id) for s in presentation.slides)
    return hashlib.sha1(ids.encode()).hexdigest()[:16]


def cached(cache_dir, presentation):
    path = Path(cache_dir) / CACHE_NAME if cache_dir else None
    if not path or not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    return data["parts"] if data.get("fingerprint") == fingerprint(presentation) else None


def structure(path, cache_dir=None):
    """cache_dir: the deck's workspace folder, where Claude's outline is kept."""
    presentation = Presentation(path)
    slides = list(presentation.slides)
    titles = [title_of(s) for s in slides]
    parts, source = from_sections(presentation, titles), "sections"
    if not parts:
        parts, source = from_outline_slides(slides, titles), "outline"
    if not parts:
        parts, source = cached(cache_dir, presentation), "claude"
    if not parts:
        source = "titles"
        parts = [{"name": t["name"], "range": t["range"], "children": []} for t in topics(titles, 1, len(slides))]
    return {"source": source, "count": len(slides), "parts": parts}


def save_claude_structure(deck, data):
    """Check Claude's outline and keep it for this deck. Returns the cleaned parts."""
    presentation = Presentation(deck.working)
    count = len(presentation.slides)
    titles = [title_of(s) for s in presentation.slides]
    parts = data["parts"] if isinstance(data, dict) else data

    def checked(node, lo, hi, where):
        a, b = (int(v) for v in node["range"])
        if not (lo <= a <= b <= hi):
            raise ValueError(f"{where}「{node['name']}」的範圍 {a}–{b} 超出 {lo}–{hi}")
        return str(node["name"]).strip(), a, b

    out = []
    for part in parts:
        name, a, b = checked(part, 1, count, "大段")
        children = []
        for sec in part.get("children") or []:
            s_name, s, e = checked(sec, a, b, "小節")
            children.append({"name": s_name, "range": [s, e], "children": topics(titles, s, e)})
        out.append({"name": name, "range": [a, b], "children": children or topics(titles, a, b)})
    if not out:
        raise ValueError("沒有任何大段")
    (deck.folder / CACHE_NAME).write_text(
        json.dumps({"fingerprint": fingerprint(presentation), "parts": out}, ensure_ascii=False, indent=1),
        encoding="utf-8")
    return out


def main():
    """python -m app.structure show | set <file.json>"""
    from .deck import active_deck
    sys.stdout.reconfigure(encoding="utf-8")
    deck = active_deck()
    if deck is None:
        sys.exit("還沒有開啟簡報")
    if len(sys.argv) >= 3 and sys.argv[1] == "set":
        try:
            parts = save_claude_structure(deck, json.loads(Path(sys.argv[2]).read_text(encoding="utf-8")))
        except (ValueError, KeyError, TypeError) as exc:
            sys.exit(f"沒有存：{exc}")
        # The request is answered: stop showing "Claude 修改中".
        from .deck import write_json
        for sub_path, sub in deck.submissions():
            if sub["status"] == "read" and all(a["target"] == "structure" for a in sub["annotations"]):
                sub["status"] = "done"
                write_json(sub_path, sub)
        print(f"已存 {len(parts)} 個大段，標註台會自動更新。")
        return
    s = structure(deck.working, deck.folder)
    print(f"來源：{s['source']}（{s['count']} 頁）")
    for part in s["parts"]:
        print(f"{part['name']}  [{part['range'][0]}–{part['range'][1]}]")
        for sec in part.get("children", []):
            print(f"   {sec['name']}  [{sec['range'][0]}–{sec['range'][1]}]")


if __name__ == "__main__":
    main()


def describe(scope):
    """'Algorithm › Track-aware Layer Reassignment（第 19–28 頁）' for reports."""
    a, b = scope["range"]
    pages = f"第{a}頁" if a == b else f"第{a}–{b}頁"
    return f"{scope['name']}（{pages}）"
