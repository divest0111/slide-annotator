"""The deck's outline as parts → sections → topics, so a deck-wide comment can
target "Algorithm › Track-aware Layer Reassignment" instead of page numbers.

Where the structure comes from, best first:
1. PowerPoint sections, if the file has them.
2. "Outline" slides: each part starts with one, the current part in black and the
   others grey; its indented items are that part's sections.
3. Otherwise: consecutive slides with the same title form one topic.
"""
import re

from pptx import Presentation
from pptx.oxml.ns import qn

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
    shape = slide.shapes.title
    if shape is not None and shape.has_text_frame:
        return shape.text_frame.text.strip()
    return ""


def is_grey(paragraph):
    """True when the text is greyed out, i.e. not the part this outline slide is about."""
    for run in paragraph.runs:
        try:
            color = run.font.color
            if color is not None and color.type is not None and color.rgb is not None:
                r, g, b = color.rgb[0], color.rgb[1], color.rgb[2]
                return abs(r - g) < 16 and abs(g - b) < 16 and r > 140
        except (AttributeError, TypeError, ValueError):
            pass
    return False


def outline_items(slide):
    """[(level, text, grey)] of an outline slide's list."""
    items = []
    title = slide.shapes.title
    for shape in slide.shapes:
        if shape == title or not shape.has_text_frame:
            continue
        for p in shape.text_frame.paragraphs:
            text = p.text.strip()
            if text and not text.isdigit() and text != "#":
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
    return parts


def from_outline_slides(slides, titles):
    count = len(slides)
    marks = [n for n, t in enumerate(titles, 1) if OUTLINE_TITLES.match(t.strip())]
    parts = []
    for i, n in enumerate(marks):
        items = outline_items(slides[n - 1])
        current = [it for it in items if it[0] == 0 and not it[2]]
        # The overview outline (nothing greyed) is not a part of its own.
        if len(current) != 1:
            continue
        end = (marks[i + 1] - 1) if i + 1 < len(marks) else count
        start = n + 1
        if start > end:
            continue
        name = current[0][1]
        # Indented items right after the current part are its sections.
        at = items.index(current[0])
        names = []
        for level, text, grey in items[at + 1:]:
            if level == 0:
                break
            names.append(text)
        parts.append({"name": name, "range": [n, end], "children": sections(slides, titles, names, start, end)})
    if parts:
        # Slides after the last part (e.g. Thanks) and before the first are left out on purpose.
        return parts
    return []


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


def structure(path):
    presentation = Presentation(path)
    slides = list(presentation.slides)
    titles = [title_of(s) for s in slides]
    parts = from_sections(presentation, titles) or from_outline_slides(slides, titles)
    source = "sections" if parts and from_sections(presentation, titles) else "outline" if parts else "titles"
    if not parts:
        parts = [{"name": t["name"], "range": t["range"], "children": []} for t in topics(titles, 1, len(slides))]
    return {"source": source, "count": len(slides), "parts": parts}


def describe(scope):
    """'Algorithm › Track-aware Layer Reassignment（第 19–28 頁）' for reports."""
    a, b = scope["range"]
    pages = f"第{a}頁" if a == b else f"第{a}–{b}頁"
    return f"{scope['name']}（{pages}）"
