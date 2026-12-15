"""Apply small, targeted edits to the working pptx while keeping its formatting.

Text edits only touch ordinary text runs, so equations (which live in separate
XML elements inside the paragraph) are left exactly as they were.
"""
import copy
import os
import shutil
import sys

from pptx import Presentation
from pptx.oxml.ns import qn
from pptx.util import Pt

from . import profile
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


def snapshot(deck, slides):
    """Remember the file and slide images before a change, so it can be undone."""
    state = deck.state
    name = f"v{state['version']:04d}.pptx"
    shutil.copyfile(deck.working, deck.history_dir / name)
    # Within one round (one 送出 → several saves by Claude) "修改前" stays the state
    # before the round, so a slide already changed in this round keeps its first image.
    kept = set(state["round"]["slides"]) if state.get("round") else set()
    for n in slides:
        if n not in kept and deck.image(n).exists():
            shutil.copyfile(deck.image(n), deck.image(n, previous=True))
    state["history"].append({"file": name, "slides": sorted(slides)})
    deck.save_state(state)


def finish(deck, slides, reply, by_user=False):
    deck.render(slides)
    state = deck.state
    state["version"] += 1
    state["changed"] = sorted(slides)
    state["reply"] = reply
    if state["history"]:
        state["history"][-1]["reply"] = reply
    if state["history"]:
        before = deck.history_dir / state["history"][-1]["file"]
        changes = profile.change_list(before, deck.working, slides)
        # Shown in the annotator: everything Claude changed in this round, against the
        # file as it was when the round began (Claude may save several times per round).
        if by_user:
            state["changes"], state["round"] = [], None
        else:
            round_ = state.get("round") or {"file": state["history"][-1]["file"], "slides": []}
            round_["slides"] = sorted(set(round_["slides"]) | set(slides))
            state["round"] = round_
            state["changes"] = (changes if round_["file"] == state["history"][-1]["file"] else
                                profile.change_list(deck.history_dir / round_["file"], deck.working, round_["slides"]))
        deck.save_state(state)
        deck.remember({"by": "user" if by_user else "claude", "reply": reply, "changes": changes})
        profile.record_changes(deck, before, slides,
                               "你直接修改" if by_user else "Claude 修改",
                               "" if by_user else reply, counts=by_user, changes=changes)
    else:
        state["changes"] = []
        deck.save_state(state)
    if by_user:
        return
    for path, sub in deck.submissions():
        if sub["status"] == "read":
            sub["status"] = "done"
            write_json(path, sub)


def reload_external(deck):
    """Re-render after the file was changed in PowerPoint, and log what changed."""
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


LOCKED = "存檔失敗：請先在 PowerPoint 關閉 {name}，再重試。"


def open_in_powerpoint(path):
    """PowerPoint for Mac does not lock the files it has open: saving would succeed, and
    PowerPoint would later save its own copy over the edit. Windows reports PermissionError."""
    if sys.platform != "darwin":
        return False
    from .mac import powerpoint
    try:
        return powerpoint.is_open(path)
    except powerpoint.PowerPointError:
        return False


def apply_ops(deck, ops, reply="", by_user=False):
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
    snapshot(deck, changed)
    try:
        os.replace(tmp, working)
    except PermissionError:
        tmp.unlink(missing_ok=True)
        state = deck.state
        state["history"].pop()
        deck.save_state(state)
        raise EditError(LOCKED.format(name=working.name))
    finish(deck, changed, reply, by_user)
    return sorted(changed)


def revert(deck):
    """Undo the most recent change."""
    state = deck.state
    if not state.get("history"):
        raise EditError("沒有可以退回的版本")
    last = state["history"][-1]
    if open_in_powerpoint(deck.working):
        raise EditError(LOCKED.format(name=deck.working.name))
    try:
        shutil.copyfile(deck.history_dir / last["file"], deck.working)
    except PermissionError:
        raise EditError(LOCKED.format(name=deck.working.name))
    slides = last["slides"]
    for n in slides:
        if deck.image(n).exists():
            shutil.copyfile(deck.image(n), deck.image(n, previous=True))
    deck.render(slides or None)
    state = deck.state
    state["history"].pop()
    state["version"] += 1
    state["changed"] = slides
    state["reply"] = "已退回上一版。"
    state["changes"], state["round"] = [], None
    deck.save_state(state)
    profile.record_revert(deck, slides, last.get("reply", ""))
    deck.remember({"by": "revert", "reply": last.get("reply", ""), "slides": slides})
    return slides
