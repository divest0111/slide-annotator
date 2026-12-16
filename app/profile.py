"""Remember what the user asks for. Shared rules and one presentation's own records are kept apart,
so what is decided for one deck never leaks into the next one.

Shared, in the annotator's folder (profile/):
  profile/lab/rules.md        the lab's template rules (group meeting slides), the same for everyone
  profile/lab/template.pptx   the lab's template
  profile/slide-style.md      the user's own habits for every presentation (Claude writes,
                              the user approves)
One presentation, next to its pptx (<folder>/.slide-annotator/<name>/, see deck.py):
  notes.md                    decisions for this presentation only (written by Claude)
  log.md                      every comment and change on it, appended automatically
  memory.jsonl                edits, reverts and the user's own rewrites, for the reports

Command line (for the open presentation):
  python -m app.profile status          how much has piled up since the last summary
  python -m app.profile new             print the log entries not yet summarised
  python -m app.profile done            mark them as summarised
  python -m app.profile note "..."      log a preference the user said in chat
"""
import difflib
import hashlib
import re
import sys
import time
from pathlib import Path

from pptx import Presentation
from pptx.oxml.ns import qn

from . import config
from .deck import active_deck, notes_text, read_json, write_json

PROFILE = config.ROOT / "profile"
LAB = PROFILE / "lab"
THRESHOLD = 10      # new entries before Claude is asked to summarise
MATH_TEXT = "{http://schemas.openxmlformats.org/officeDocument/2006/math}t"
FALLBACK = "{http://schemas.openxmlformats.org/markup-compatibility/2006}Fallback"
TARGETS = {"paragraph": "投影片文字", "notes": "講稿", "region": "框選區域",
           "shape": "圖片或物件", "slide": "整頁", "deck": "整體方向"}


def records(deck):
    """Where the log and its counters go: the presentation's own folder, or profile/ when no
    presentation is open (a preference said in chat before opening one)."""
    return deck.notes_dir if deck is not None else PROFILE


def log_path(deck):
    return records(deck) / "log.md"


def style_path():
    return PROFILE / "slide-style.md"


def lab_rules_path():
    return LAB / "rules.md"


def lab_template_path():
    return LAB / "template.pptx"


def deck_name(deck):
    return deck.name


def deck_summary_path(deck):
    return deck.notes_dir / "notes.md"


def load_state(deck):
    return read_json(records(deck) / "profile.json", {"pending": 0, "read_to": 0, "chains": {}})


def save_state(state, deck):
    records(deck).mkdir(parents=True, exist_ok=True)
    write_json(records(deck) / "profile.json", state)


def append(deck, title, lines, count):
    """Add one entry to the log. `count` is how many pieces of feedback it holds."""
    records(deck).mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y-%m-%d %H:%M")
    with open(log_path(deck), "a", encoding="utf-8", newline="\n") as f:
        f.write(f"\n## {stamp}｜{title}\n" + "\n".join(lines) + "\n")
    state = load_state(deck)
    state["pending"] += count
    save_state(state, deck)


def one_line(text):
    return " ".join(str(text).split())


# ---- what the user said ---------------------------------------------------
def record_comments(deck, annotations):
    lines = []
    for a in annotations:
        if a["target"] == "deck":
            if a.get("scopes"):
                scope = "、".join(s["name"] for s in a["scopes"])
            else:
                scope = f"第 {a['range'][0]}–{a['range'][1]} 頁" if a.get("range") else "整份"
            lines.append(f"- {scope} 整體方向")
        else:
            lines.append(f"- 第 {a['slide']} 頁 {TARGETS.get(a['target'], a['target'])}")
        if a.get("text"):
            lines.append(f"  - 指的是：{one_line(a['text'])}")
        lines.append(f"  - 意見：{one_line(a['comment'])}")
    append(deck, f"{deck_name(deck)}｜你的意見", lines, len(annotations))


def record_note(text, deck=None):
    append(deck, f"{deck_name(deck) if deck else '一般'}｜你在聊天室說的", [f"- {one_line(text)}"], 1)


def record_revert(deck, slides, reply):
    pages = "、".join(map(str, slides))
    lines = [f"- 退回了第 {pages} 頁的修改"]
    if reply:
        lines.append(f"  - 被退回的是：{one_line(reply)}")
    append(deck, f"{deck_name(deck)}｜退回上一版（代表這次改法你不滿意）", lines, 1)


# ---- what actually changed ------------------------------------------------
def visible(node):
    return not any(a.tag == FALLBACK for a in node.iterancestors())


def slide_content(slide):
    shapes = {}
    for props in slide._element.iter(qn("p:cNvPr")):
        element = props.getparent().getparent()
        if element.tag in (qn("p:spTree"), qn("p:grpSp")) or not visible(props):
            continue
        paras = []
        for p in element.iter(qn("a:p")):
            text = "".join(t.text or "" for t in p.iter(qn("a:t"), MATH_TEXT) if visible(t))
            if text.strip():
                paras.append(text.strip())
        offset, extent = element.find(".//" + qn("a:off")), element.find(".//" + qn("a:ext[@cx]"))
        box = None
        if offset is not None and extent is not None:
            values = (offset.get("x"), offset.get("y"), extent.get("cx"), extent.get("cy"))
            box = "左 {}、上 {}、寬 {}、高 {}（pt）".format(*(round(int(v) / 12700) for v in values))
        sizes = sorted({int(r.get("sz")) / 100 for r in element.iter(qn("a:rPr")) if r.get("sz")})
        image = None
        blip = element.find(".//" + qn("a:blip"))
        if blip is not None and blip.get(qn("r:embed")):
            blob = slide.part.related_part(blip.get(qn("r:embed"))).blob
            image = hashlib.sha1(blob).hexdigest()[:8]
        shapes[props.get("id")] = {"paras": paras, "box": box, "sizes": sizes, "image": image}
    sentences = [s.strip() for s in re.split(r"(?<=[。！？!?\n])", notes_text(slide)) if s.strip()]
    return shapes, sentences


def block_changes(before, after):
    """Pairs of (old, new) text for the parts that differ between two lists."""
    matcher = difflib.SequenceMatcher(None, before, after, autojunk=False)
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            continue
        old, new = before[i1:i2], after[j1:j2]
        if len(old) == len(new):
            yield from zip(old, new)
        else:
            yield " / ".join(old), " / ".join(new)


def change_list(old_path, new_path, slides=None):
    """Every difference as a dict: slide, kind, shape id (None for notes), before, after."""
    old, new = list(Presentation(old_path).slides), list(Presentation(new_path).slides)
    empty = {"paras": [], "box": None, "sizes": [], "image": None}
    changes = []

    def add(n, kind, shape, before, after):
        changes.append({"slide": n, "kind": kind, "shape": shape, "before": before, "after": after})

    if len(old) != len(new):
        add(0, "頁數", None, f"{len(old)} 頁", f"{len(new)} 頁")
    for n in sorted(slides or range(1, min(len(old), len(new)) + 1)):
        if n > min(len(old), len(new)):
            continue
        (a, a_notes), (b, b_notes) = slide_content(old[n - 1]), slide_content(new[n - 1])
        for shape_id in sorted(set(a) | set(b), key=int):
            x, y = a.get(shape_id, empty), b.get(shape_id, empty)
            for p, q in block_changes(x["paras"], y["paras"]):
                add(n, "投影片文字", shape_id, p, q)
            if x["box"] and y["box"] and x["box"] != y["box"]:
                add(n, "位置大小", shape_id, x["box"], y["box"])
            if x["sizes"] and y["sizes"] and x["sizes"] != y["sizes"]:
                add(n, "字級", shape_id, str(x["sizes"]), str(y["sizes"]))
            if x["image"] != y["image"]:
                add(n, "圖片", shape_id, x["image"] or "", y["image"] or "")
        for p, q in block_changes(a_notes, b_notes):
            add(n, "講稿", None, p, q)
    return changes


def diff(old_path, new_path, slides=None):
    return [(c["slide"], c["kind"], c["before"], c["after"])
            for c in change_list(old_path, new_path, slides)]


def record_changes(deck, old_path, slides, source, reply="", counts=False, changes=None):
    """Log before/after. `counts` is True when the user made the change themselves.
    `changes` is a change_list() result already computed by the caller."""
    if changes is None:
        changes = change_list(old_path, deck.working, slides)
    changes = [(c["slide"], c["kind"], c["before"], c["after"]) for c in changes]
    if not changes:
        return 0
    name = deck_name(deck)
    chains = load_state(deck)["chains"]
    lines = [f"說明：{one_line(reply)}"] if reply else []
    for n, kind, before, after in changes:
        # How many times in a row this same piece of text has been rewritten.
        times = chains.get(f"{name}|{n}|{kind}|{before}", 0) + 1
        chains[f"{name}|{n}|{kind}|{after}"] = times
        repeat = f"（同一處第 {times} 次修改）" if times > 1 else ""
        lines.append(f"- 第 {n} 頁 {kind}{repeat}")
        lines.append(f"  - 改前：{one_line(before) or '（沒有）'}")
        lines.append(f"  - 改後：{one_line(after) or '（刪掉）'}")
    state = load_state(deck)
    state["chains"] = chains
    save_state(state, deck)
    append(deck, f"{name}｜{source}", lines, len(changes) if counts else 0)
    return len(changes)


# ---- style rules handed to Claude every round --------------------------------
def guide_version(path):
    data = path.read_bytes()
    stamp = time.strftime("%m/%d %H:%M", time.localtime(path.stat().st_mtime))
    return hashlib.sha1(data).hexdigest()[:6], stamp


def key_rules(text):
    """The top-level rules the user asked for in person ([我]), one line each."""
    return [line.strip() for line in text.splitlines()
            if line.startswith("- ") and "[我]" in line]


def style_briefing(deck):
    """Lines for the wait report, so the rules are always the current file and
    sit right next to the comments, however long the chat has become.

    Three layers, broadest first: the lab's template rules, the user's own style, and the
    decisions for this presentation only. A file that changed since the last report is printed
    in full and marked as replacing the earlier version. An unchanged one is printed as its key
    lines plus its version, which is cheap enough to repeat every round."""
    layers = [("實驗室公版", lab_rules_path()), ("個人風格（所有簡報）", style_path()),
              ("這份簡報的決定", deck_summary_path(deck))]
    guides = [(label, path) for label, path in layers if path.exists()]
    if not guides:
        return []
    state = load_state(deck)
    seen = state.setdefault("guides_seen", {})
    lines = []
    for label, path in guides:
        name = f"{label}：{path}"
        digest, stamp = guide_version(path)
        text = path.read_text(encoding="utf-8")
        if seen.get(str(path)) != digest:
            lines.append(f"【{name} 有更新（版本 {digest}，{stamp}）：以下是完整新版，"
                         f"取代這個對話之前讀到的版本】")
            lines += ["   " + line for line in text.strip().splitlines()]
            seen[str(path)] = digest
        elif path != deck_summary_path(deck):
            lines.append(f"【{name} 沒變（版本 {digest}，{stamp}）。重點如下；"
                         f"這個對話還沒讀過全文的話先讀全文】")
            lines += ["   " + line for line in key_rules(text)]
        else:
            lines.append(f"【{name} 沒變（版本 {digest}，{stamp}）】")
            lines += ["   " + line for line in text.strip().splitlines() if line.startswith("- ")]
    save_state(state, deck)
    return lines


# ---- summarising ------------------------------------------------------------
def new_entries(deck):
    path = log_path(deck)
    if not path.exists():
        return ""
    return path.read_bytes()[load_state(deck)["read_to"]:].decode("utf-8", errors="replace")


def mark_summarised(deck):
    state = load_state(deck)
    state["pending"] = 0
    state["read_to"] = log_path(deck).stat().st_size if log_path(deck).exists() else 0
    save_state(state, deck)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    command = sys.argv[1] if len(sys.argv) > 1 else "status"
    deck = active_deck()
    where = f"「{deck.name}」" if deck else "（還沒開簡報）"
    if command == "status":
        print(f"{where}上次整理後新增 {load_state(deck)['pending']} 則（滿 {THRESHOLD} 則就該整理）")
    elif command == "new":
        if deck:
            from . import edit      # what the user is still typing counts too (edit imports this module)
            edit.settle(deck)
        print(f"{where}的紀錄：{log_path(deck)}")
        print(new_entries(deck).strip() or "沒有新紀錄。")
    elif command == "done":
        mark_summarised(deck)
        print("已標記為整理完成。")
    elif command == "note" and len(sys.argv) > 2:
        record_note(sys.argv[2], deck)
        print(f"已記在{where}的紀錄。")
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
