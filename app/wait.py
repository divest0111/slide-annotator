"""Block until the user presses 送出, then print a compact report for Claude.

  python -m app.wait          wait for the next submission, print it, exit
  python -m app.wait --now    print whatever is pending and exit immediately

It also exits when the user closes the annotator, or when another chat starts
its own wait (the newest one takes over, so nobody has to stop the old one).
"""
import argparse
import os
import sys
import time

from PIL import Image

from . import config, profile, structure
from .deck import active_deck, read_json, write_json

HEARTBEAT = config.WORKSPACE / "listening"
LISTENER = config.WORKSPACE / "listener"    # which wait process receives comments
CLOSED = config.WORKSPACE / "closed"        # exists after the user closes the annotator
CLOSED_MESSAGE = f"使用者關閉了{config.APP}。不要再啟動 app.wait，用一句話告知即可。"
TAKEN_OVER_MESSAGE = "另一個聊天室接手接收意見了。這邊不要再啟動 app.wait，用一句話告知即可。"
KIND = {"text": "文字方塊", "picture": "圖片", "table": "表格", "shape": "圖形"}
PYTHON = ".venv\\Scripts\\python" if sys.platform == "win32" else ".venv/bin/python"


def crop(deck, annotation, name):
    """Cut out the region the user marked, so Claude only has to look at that part."""
    image_path = deck.image(annotation["slide"])
    if not image_path.exists() or not annotation.get("box"):
        return None
    image = Image.open(image_path)
    scale = image.width / deck.geometry["width"]
    x, y, w, h = annotation["box"]
    pad = 12
    area = (max(int(x * scale) - pad, 0), max(int(y * scale) - pad, 0),
            min(int((x + w) * scale) + pad, image.width),
            min(int((y + h) * scale) + pad, image.height))
    if area[2] <= area[0] or area[3] <= area[1]:
        return None
    out = deck.inbox_dir / f"{name}.png"
    piece = image.crop(area)
    piece.thumbnail((900, 900))
    piece.save(out)
    return out


def describe_shapes(shapes):
    return "、".join(
        f"shape {s['id']}（{KIND.get(s['kind'], s['kind'])}"
        + (f" box={[round(v) for v in s['box']]}" if s.get("box") else "") + "）"
        for s in shapes)


def short(text, limit=60):
    text = " ".join(str(text).split())
    return text if len(text) <= limit else text[:limit] + "…"


def past_edits(deck, slides, per_slide=3, preferences=8):
    """Earlier edits on these slides, newest first, kept short to save tokens.

    The user's own choices (reverted changes, text they changed back themselves) matter most for
    not repeating a mistake, so up to `preferences` of them are kept per slide; Claude's own
    earlier edits are only context, so just the latest `per_slide` of those.
    """
    memories = deck.memories()
    lines = []
    for n in slides:
        mine, theirs = [], []           # Claude's edits / the user's choices, newest first
        for entry in reversed(memories):
            if entry["by"] == "revert":
                if n in entry.get("slides", []) and len(theirs) < preferences:
                    theirs.append(f"使用者退回過：{short(entry.get('reply', ''))}（別再這樣改）")
            else:
                target = theirs if entry["by"] == "user" else mine
                limit = preferences if entry["by"] == "user" else per_slide
                who = "使用者自己改" if entry["by"] == "user" else "Claude 改"
                for c in entry.get("changes", []):
                    if c["slide"] == n and c["kind"] in ("投影片文字", "講稿") and len(target) < limit:
                        target.append(f"{who}{c['kind']}：{short(c['before'], 40)} → {short(c['after'], 40)}")
            if len(mine) >= per_slide and len(theirs) >= preferences:
                break
        if theirs:
            lines.append(f"第{n}頁使用者的偏好（新到舊，不要再犯）：")
            lines += [f"   - {line}" for line in theirs]
        if mine:
            lines.append(f"第{n}頁 Claude 以前的修改（新到舊）：")
            lines += [f"   - {line}" for line in mine]
    return lines


def report(deck, submission):
    notes = deck.geometry["slides"]
    lines = [f"收到 {len(submission['annotations'])} 則意見｜工作檔：{deck.working}"]
    for i, a in enumerate(submission["annotations"], start=1):
        target = a["target"]
        head = f"#{i} 第{a['slide']}頁｜"
        if target == "structure":
            lines.append(f"#{i} 整理章節：程式從這份簡報抓不到大綱（沒有 PowerPoint 章節，也沒有 Outline 頁）。")
            lines.append("   照 CLAUDE.md「整理章節」：看 app.outline，寫 JSON，再執行 app.structure set。不用改投影片。")
            continue
        if target == "deck":
            if a.get("scopes"):
                scope = "、".join(structure.describe(s) for s in a["scopes"])
            else:
                scope = f"第{a['range'][0]}–{a['range'][1]}頁" if a.get("range") else "整份"
            lines.append(f"#{i} 整體方向（{scope}）")
            lines.append(f"   目標：{a['comment']}")
            continue
        if target == "paragraph":
            head += f"shape {a['shape']}"
            if a.get("cell"):
                head += f" 儲存格{a['cell']}"
            head += f" 第{a['para']}段"
        elif target == "notes":
            head += f"講稿 第{a.get('sentence', '?')}句"
            if a.get("phrase"):
                head += "（只針對反白的詞，原文是那個詞）"
                if a.get("context"):
                    lines.append(head)
                    head = f"   所在句：{a['context']}"
        elif target == "shape":
            head += describe_shapes(a.get("shapes", []))
        elif target == "region":
            head += f"框選區域 box={[round(v) for v in a['box']]}"
            if a.get("shapes"):
                head += " 內含 " + describe_shapes(a["shapes"])
        else:
            head += "整頁"
        lines.append(head)
        if a.get("text"):
            lines.append(f"   原文：{a['text']}")
        if target in ("region", "shape"):
            path = crop(deck, a, f"crop_{submission['id']}_{i}")
            if path:
                lines.append(f"   截圖：{path}")
        lines.append(f"   意見：{a['comment']}")
    if any(a["target"] == "slide" for a in submission["annotations"]):
        for n in sorted({a["slide"] for a in submission["annotations"] if a["target"] == "slide"}):
            lines.append(f"（第{n}頁整頁圖：{deck.image(n)}；講稿 {len(notes[str(n)].get('notes', ''))} 字）")
    if any(a["target"] == "deck" for a in submission["annotations"]):
        lines.append(f"有整體方向：先執行 {PYTHON} -X utf8 -m app.outline [起 迄] 看大綱，"
                     "照 CLAUDE.md「整體方向」規劃再改。")
    lines += past_edits(deck, sorted({a["slide"] for a in submission["annotations"] if a["slide"]}))
    lines += profile.style_briefing(deck)
    if any(a["target"] != "structure" for a in submission["annotations"]):
        lines.append(f"改完後執行：{PYTHON} -m app.apply <ops.json> --reply \"改了什麼\"")
    pending = profile.load_state(deck)["pending"]
    if pending >= profile.THRESHOLD:
        lines.append(f"這份簡報已累積 {pending} 則新紀錄：改完後整理（步驟見 CLAUDE.md「整理紀錄」）")
    lines.append(f"這份簡報的紀錄在 {deck.notes_dir}；操作說明在 {config.ROOT / 'CLAUDE.md'}"
                 f"（指令都在 {config.ROOT} 執行；這個對話還沒讀過，或記不清楚時，先讀它）")
    return "\n".join(lines)


def take_pending():
    deck = active_deck()
    if deck is None:
        return None
    reports = []
    for path, sub in deck.submissions():
        if sub["status"] == "new":
            reports.append(report(deck, sub))
            sub["status"] = "read"
            write_json(path, sub)
    return "\n\n".join(reports) or None


def current_listener():
    try:
        return read_json(LISTENER)
    except (OSError, ValueError):
        return None


def listen(stop=None):
    """Wait for comments. Only the most recently started listener receives them.

    Returns (kind, text): kind is "report" (text = the report), "closed", "taken" or "stopped".
    """
    me = f"{os.getpid()}-{time.time()}"
    write_json(LISTENER, me)
    try:
        while True:
            if stop is not None and stop.is_set():
                return "stopped", ""
            if CLOSED.exists():
                return "closed", CLOSED_MESSAGE
            owner = current_listener()
            if owner is not None and owner != me:
                return "taken", TAKEN_OVER_MESSAGE
            pending = take_pending()
            if pending:
                return "report", pending
            HEARTBEAT.write_text(str(time.time()))
            time.sleep(1)
    finally:
        if current_listener() == me:
            HEARTBEAT.unlink(missing_ok=True)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--now", action="store_true")
    args = parser.parse_args()
    # A plain kill (SIGTERM) also leaves through `finally`, so "Claude 在線" does not stay lit.
    import signal
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    config.WORKSPACE.mkdir(exist_ok=True)
    if args.now:
        print(take_pending() or "目前沒有新的意見。")
    else:
        print(listen()[1])


if __name__ == "__main__":
    main()
