"""Apply small, targeted edits to the working pptx while keeping its formatting.

Text edits only touch ordinary text runs, so equations (which live in separate
XML elements inside the paragraph) are left exactly as they were.
"""
import copy
import os
import shutil
import sys
import time
from contextlib import contextmanager

from pptx import Presentation
from pptx.oxml.ns import qn
from pptx.util import Pt

from . import config, profile
from .deck import notes_text, write_json

MC ="{http://schemas.openxmlformats.org/markup-compatibility/2006}"
RUN_TAGS = (qn("a:r"), qn("a:fld"))
PARA_PROPS = (qn("a:pPr"), qn("a:endParaRPr"))


class EditError(Exception):
    pass


def find_shape(slide, shape_id):
    for props in slide._element.iter(qn("p:cNvPr")):
        if props.get("id") != str(shape_id):
            continue
        # Equation shapes are stored twice; the Fallback copy is only a picture.
        if any(a.tag == MC + "Fallback" for a in props.iterancestors()):
            continue
        return props.getparent().getparent()
    raise EditError(f"找不到 shape {shape_id}")


def paragraphs(shape, cell=None):
    if cell:
        table = shape.find(".//" + qn("a:tbl"))
        try:
            tc = table.findall(qn("a:tr"))[cell[0] - 1].findall(qn("a:tc"))[cell[1] - 1]
        except (AttributeError, IndexError):
            raise EditError(f"找不到表格儲存格 {cell}")
        body = tc.find(qn("a:txBody"))
    else:
        body = shape.find(qn("p:txBody"))
    if body is None:
        raise EditError("這個物件沒有文字")
    return body.findall(qn("a:p"))


def segments(paragraph):
    """Groups of consecutive text runs; equations and line breaks separate them."""
    group = []
    for child in paragraph:
        if child.tag in PARA_PROPS:
            continue
        if child.tag in RUN_TAGS:
            group.append(child)
        else:
            if group:
                yield group
            group = []
    if group:
        yield group


def run_text(run):
    node = run.find(qn("a:t"))
    return (node.text or "") if node is not None else ""


def replace_in_paragraph(paragraph, find, replacement):
    for runs in segments(paragraph):
        texts = [run_text(r) for r in runs]
        start = "".join(texts).find(find)
        if start < 0:
            continue
        end = start + len(find)
        offset, placed = 0, False
        for run, text in zip(runs, texts):
            lo, hi = offset, offset + len(text)
            offset = hi
            if hi <= start or lo >= end:
                continue
            new = text[:max(start - lo, 0)]
            if not placed:
                new += replacement      # keeps the formatting of the first matched run
                placed = True
            if end < hi:
                new += text[end - lo:]
            if new:
                run.find(qn("a:t")).text = new
            else:
                paragraph.remove(run)
        return True
    return False


def set_paragraph(paragraph, text):
    groups = list(segments(paragraph))
    others = [c for c in paragraph if c.tag not in RUN_TAGS + PARA_PROPS]
    if others or len(groups) != 1:
        raise EditError("這一段含有公式或換行，請改用 find/replace 只換文字部分")
    runs = groups[0]
    runs[0].find(qn("a:t")).text = text
    for extra in runs[1:]:
        paragraph.remove(extra)


def pick(paras, number):
    if not number or not 1 <= number <= len(paras):
        raise EditError(f"段落 {number} 不存在（共 {len(paras)} 段）")
    return paras[number - 1]


def op_replace_text(slide, op):
    paras = paragraphs(find_shape(slide, op["shape"]), op.get("cell"))
    if "find" not in op:
        set_paragraph(pick(paras, op.get("para")), op["replace"])
        return
    number = op.get("para")
    ordered = ([pick(paras, number)] if number else []) + paras
    if not any(replace_in_paragraph(p, op["find"], op["replace"]) for p in ordered):
        raise EditError(f"找不到文字：{op['find']!r}（如果跨過公式，請分段替換）")


def op_delete_paragraph(slide, op):
    paras = paragraphs(find_shape(slide, op["shape"]), op.get("cell"))
    if len(paras) < 2:
        raise EditError("只剩一段，不能刪除")
    target = pick(paras, op.get("para"))
    target.getparent().remove(target)


def op_add_paragraph(slide, op):
    """Insert after paragraph `para`, copying its bullet level and style."""
    paras = paragraphs(find_shape(slide, op["shape"]), op.get("cell"))
    model = pick(paras, op.get("para"))
    new = copy.deepcopy(model)
    for child in list(new):
        if child.tag not in RUN_TAGS + PARA_PROPS:
            new.remove(child)
    runs = [c for c in new if c.tag == qn("a:r")]
    if not runs:
        raise EditError("參考段落沒有可複製的文字格式")
    runs[0].find(qn("a:t")).text = op["text"]
    for extra in [c for c in new if c.tag in RUN_TAGS and c is not runs[0]]:
        new.remove(extra)
    model.addnext(new)


def op_set_font_size(slide, op):
    paras = paragraphs(find_shape(slide, op["shape"]), op.get("cell"))
    targets = [pick(paras, op["para"])] if op.get("para") else paras
    size = str(int(round(op["size"] * 100)))
    for p in targets:
        for run in (c for c in p if c.tag in RUN_TAGS):
            props = run.find(qn("a:rPr"))
            if props is None:
                props = run.makeelement(qn("a:rPr"), {})
                run.insert(0, props)
            props.set("sz", size)


def shape_object(slide, shape_id):
    def walk(shapes):
        for shape in shapes:
            if shape.shape_id == shape_id:
                return shape
            if shape.shape_type == 6:
                found = walk(shape.shapes)
                if found is not None:
                    return found
        return None

    shape = walk(slide.shapes)
    if shape is None:
        raise EditError(f"找不到可移動的 shape {shape_id}")
    return shape


def op_set_box(slide, op):
    """Move or resize. Units are points, the same as in the annotation report."""
    shape = shape_object(slide, op["shape"])
    # Placeholders inherit their position; set all four so none falls back to 0.
    current = [shape.left, shape.top, shape.width, shape.height]
    names = ("left", "top", "width", "height")
    for name, old in zip(names, current):
        value = Pt(op[name]) if name in op else old
        if value is not None:
            setattr(shape, name, int(value))


def op_replace_image(slide, op):
    element = find_shape(slide, op["shape"])
    blip = element.find(".//" + qn("a:blip"))
    if blip is None:
        raise EditError(f"shape {op['shape']} 不是圖片")
    if not os.path.isfile(op["image"]):
        raise EditError(f"找不到圖片檔：{op['image']}")
    _, rid = slide.part.get_or_add_image_part(op["image"])
    blip.set(qn("r:embed"), rid)
    # Drop an SVG variant if present, otherwise PowerPoint keeps showing it.
    for ext in blip.findall(qn("a:extLst")):
        blip.remove(ext)


def op_replace_notes(slide, op):
    frame = slide.notes_slide.notes_text_frame
    for p in frame._txBody.findall(qn("a:p")):
        if replace_in_paragraph(p, op["find"], op["replace"]):
            return
    text = notes_text(slide)
    if op["find"] not in text:
        raise EditError(f"講稿裡找不到：{op['find']!r}")
    frame.text = text.replace(op["find"], op["replace"], 1)


def op_set_notes(slide, op):
    slide.notes_slide.notes_text_frame.text = op["text"]


OPS = {
    "replace_text": op_replace_text,
    "delete_paragraph": op_delete_paragraph,
    "add_paragraph": op_add_paragraph,
    "set_font_size": op_set_font_size,
    "set_box": op_set_box,
    "replace_image": op_replace_image,
    "replace_notes": op_replace_notes,
    "set_notes": op_set_notes,
}


NOTES_OPS = {"replace_notes", "set_notes"}     # these leave the slide's picture as it is
USER, CLAUDE = "user", "claude"


def continues(state, slides, by):
    """Whether a change belongs to the round under way, and so to the version kept for it.
    Claude's round is everything it changes for one 送出, however many times it saves. The user's
    is one sitting at one slide: their notes are saved again and again while they type."""
    round_ = state.get("round")
    return bool(round_ and state["history"] and state["history"][-1]["file"] == round_["file"]
                and round_.get("by", CLAUDE) == by
                and (by == CLAUDE or round_["slides"] == sorted(slides)))


def settle(deck):
    """Write down the user's sitting that is still under way, as the one change it is, and end it.
    Called before anything else changes the file or reads the records."""
    state = deck.state
    round_ = state.get("round")
    if not round_ or round_.get("by") != USER:
        return
    state["round"] = None
    deck.save_state(state)
    before = deck.history_dir / round_["file"]
    if not before.exists() or not deck.last_seen.exists():
        return
    changes = profile.change_list(before, deck.last_seen, round_["slides"])
    if changes:
        deck.remember({"by": USER, "reply": "", "changes": changes})
        profile.record_changes(deck, before, round_["slides"], "你直接修改", counts=True, changes=changes)


def snapshot(deck, slides, by=CLAUDE, pictures=None):
    """Keep the file as it was before a change, so the change can be undone.
    One version per round (see continues): the first save of a round keeps the file; later saves in
    the same round only add their slides to it, so 退回上一版 undoes the whole round and ten small
    fixes are not ten versions. `pictures`: the slides that will look different (default: all).
    Each slide's picture is kept the first time the round changes it, so 修改前 shows it as it was
    before the round. Returns True when it kept a new version (so a failed change can take it back)."""
    state = deck.state
    pictures = set(slides if pictures is None else pictures)
    if continues(state, slides, by):
        entry = state["history"][-1]
        kept = set(entry.get("pictures", entry["slides"]))
        keep_pictures(deck, pictures - kept)
        entry["slides"] = sorted(set(entry["slides"]) | set(slides))
        entry["pictures"] = sorted(kept | pictures)
        deck.save_state(state)
        return False
    settle(deck)
    state = deck.state
    name = f"{deck.name}_{time.strftime('%Y%m%d-%H%M')}_v{state['version']:04d}.pptx"
    deck.history_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(deck.working, deck.history_dir / name)
    keep_pictures(deck, pictures)
    state["history"].append({"file": name, "slides": sorted(slides), "pictures": sorted(pictures),
                             "time": time.time()})
    prune_versions(deck, state)
    deck.save_state(state)
    return True


def keep_pictures(deck, slides):
    """The slides' pictures as they are now become their 修改前."""
    for n in slides:
        if deck.image(n).exists():
            shutil.copyfile(deck.image(n), deck.image(n, previous=True))


KEEP_DAYS = 30


def prune_versions(deck, state):
    """Recent versions all stay, older ones thin out, like Time Machine: the newest keep_versions
    (config.json, set in the app's settings) are kept; of older ones, the newest of each day for
    KEEP_DAYS days. So it is still possible to go back a long way without the folder filling up.
    The version this round is compared against always stays."""
    keep = max(1, int(config.load().get("keep_versions", 10)))
    in_use = (state.get("round") or {}).get("file")
    history = state["history"]
    older = history[:-keep]
    now, days, kept = time.time(), set(), set()
    for entry in reversed(older):                     # newest first: the newest of each day stays
        made = entry.get("time")
        if made is None:
            try:
                made = (deck.history_dir / entry["file"]).stat().st_mtime
            except OSError:
                continue
        day = time.strftime("%Y%m%d", time.localtime(made))
        if now - made <= KEEP_DAYS * 86400 and day not in days:
            days.add(day)
            kept.add(entry["file"])
    for entry in list(older):
        if entry["file"] in kept or entry["file"] == in_use:
            continue
        history.remove(entry)
        (deck.history_dir / entry["file"]).unlink(missing_ok=True)


@contextmanager
def replacing(deck, new):
    """Put `new` in place of the deck's working file while the block runs (it renders the new file).
    If the block fails, PowerPoint could not render it: the old file goes back exactly as it was,
    content and time, so the file and what the annotator shows never disagree.
    PermissionError: the working file is open in PowerPoint (Windows locks it)."""
    working = deck.working
    backup = working.with_name(working.stem + ".before.pptx")
    deck.changing(True)
    try:
        os.replace(working, backup)
        try:
            os.replace(new, working)
            yield
        except BaseException:
            os.replace(backup, working)
            raise
        backup.unlink(missing_ok=True)
    finally:
        deck.changing(False)


def drop_snapshot(deck):
    """Forget the snapshot just taken, when the change it was for did not happen."""
    state = deck.state
    entry = state["history"].pop()
    (deck.history_dir / entry["file"]).unlink(missing_ok=True)
    deck.save_state(state)


def finish(deck, slides, reply):
    """Render the changed slides of the working file, then record the change (app.apply --refresh)."""
    deck.render(slides)
    record(deck, slides, reply)


def record(deck, slides, reply, by=CLAUDE):
    """After the working file changed and was rendered: new version, what changed, the log."""
    state = deck.state
    state["version"] += 1
    state["changed"] = sorted(slides)
    state["reply"] = reply
    state["changes"] = []
    if state["history"]:
        entry = state["history"][-1]
        entry["reply"] = reply
        round_ = state.get("round")
        if not (round_ and round_["file"] == entry["file"] and round_.get("by", CLAUDE) == by):
            round_ = {"file": entry["file"], "slides": [], "by": by}
        before = deck.history_dir / round_["file"]
        earlier = round_["slides"]
        round_["slides"] = sorted(set(earlier) | set(slides))
        state["round"] = round_
    if by == USER or not state["history"]:      # the user's sitting is written down when it ends (settle)
        deck.save_state(state)
        return
    changes = profile.change_list(before, deck.working, slides)
    # Shown in the annotator: everything Claude changed in this round, against the file as it was
    # when the round began, on every slide it touched (Claude may save several times per round).
    state["changes"] = (changes if round_["slides"] == sorted(slides) else
                        profile.change_list(before, deck.working, round_["slides"]))
    deck.save_state(state)
    deck.remember({"by": CLAUDE, "reply": reply, "changes": changes})
    profile.record_changes(deck, before, slides, "Claude 修改", reply, changes=changes)
    for path, sub in deck.submissions():
        if sub["status"] == "read":
            sub["status"] = "done"
            write_json(path, sub)


def reload_external(deck):
    """Re-render after the file was changed in PowerPoint, and log what changed."""
    settle(deck)
    before = None
    if deck.last_seen.exists():
        before = deck.folder / "before_reload.pptx"
        shutil.copyfile(deck.last_seen, before)
    deck.render()
    if before:
        changes = profile.change_list(before, deck.working)
        profile.record_changes(deck, before, None, "你在 PowerPoint 裡改的", counts=True, changes=changes)
        if changes:
            deck.remember({"by": "user", "reply": "在 PowerPoint 裡改的", "changes": changes})
        before.unlink()


LOCKED = "請先在 PowerPoint 關閉「{name}」。"


def open_in_powerpoint(path):
    """PowerPoint for Mac does not lock the files it has open: saving would succeed, and
    PowerPoint would later save its own copy over the edit. PowerPoint for Windows locks them:
    the file then cannot be opened for writing."""
    if sys.platform != "darwin":
        try:
            with open(path, "r+b"):
                return False
        except PermissionError:
            return True
        except OSError:
            return False
    from .mac import powerpoint
    try:
        return powerpoint.is_open(path)
    except powerpoint.PowerPointError:
        return False


def apply_ops(deck, ops, reply="", by=CLAUDE):
    """All or nothing: if any edit fails, the file is not changed."""
    if deck.externally_modified():
        reload_external(deck)
    presentation = Presentation(deck.working)
    slides = list(presentation.slides)
    changed, errors = set(), []
    for index, op in enumerate(ops, start=1):
        try:
            if op.get("op") not in OPS:
                raise EditError(f"不支援的操作 {op.get('op')!r}")
            if not 1 <= op.get("slide", 0) <= len(slides):
                raise EditError(f"沒有第 {op.get('slide')} 頁")
            OPS[op["op"]](slides[op["slide"] - 1], op)
            changed.add(op["slide"])
        except KeyError as exc:
            errors.append(f"第 {index} 個操作缺少欄位 {exc}")
        except EditError as exc:
            errors.append(f"第 {index} 個操作：{exc}")
    if errors:
        raise EditError("\n".join(errors))

    working = deck.working
    if open_in_powerpoint(working):
        raise EditError(LOCKED.format(name=working.name))
    tmp = working.with_name(working.stem + ".saving.pptx")
    presentation.save(tmp)
    pictures = {op["slide"] for op in ops if op["op"] not in NOTES_OPS}
    kept = snapshot(deck, changed, by, pictures)
    try:
        with replacing(deck, tmp):
            deck.render(changed, pictures)
    except BaseException as exc:
        tmp.unlink(missing_ok=True)
        if kept:                    # a version kept for this change only; the round's own stays
            drop_snapshot(deck)
        if isinstance(exc, PermissionError):
            raise EditError(LOCKED.format(name=working.name)) from None
        raise
    record(deck, changed, reply, by)
    return sorted(changed)


def revert(deck):
    """Undo the most recent change."""
    settle(deck)
    state = deck.state
    if not state.get("history"):
        raise EditError("沒有可以退回的版本")
    last = state["history"][-1]
    working = deck.working
    if open_in_powerpoint(working):
        raise EditError(LOCKED.format(name=working.name))
    tmp = working.with_name(working.stem + ".saving.pptx")
    shutil.copyfile(deck.history_dir / last["file"], tmp)
    slides = last["slides"]
    keep_pictures(deck, slides)
    try:
        with replacing(deck, tmp):
            deck.render(slides or None)
    except BaseException as exc:
        tmp.unlink(missing_ok=True)
        if isinstance(exc, PermissionError):
            raise EditError(LOCKED.format(name=working.name)) from None
        raise
    state = deck.state
    state["history"].pop()
    # the working file is now that version: its copy is not needed, and no record lists it any more
    (deck.history_dir / last["file"]).unlink(missing_ok=True)
    state["version"] += 1
    state["changed"] = slides
    state["reply"] = "已退回上一版。"
    state["changes"], state["round"] = [], None
    deck.save_state(state)
    profile.record_revert(deck, slides, last.get("reply", ""))
    deck.remember({"by": "revert", "reply": last.get("reply", ""), "slides": slides})
    return slides
