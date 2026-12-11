"""Command line used by Claude to change the deck.

  python -m app.apply ops.json --reply "改了什麼"
  python -m app.apply --revert
  For edits the ops cannot express:
  python -m app.apply --snapshot 3,4      then edit the working pptx yourself, then
  python -m app.apply --refresh 3,4 --reply "改了什麼"
"""
import argparse
import json
import sys
from pathlib import Path

from . import edit
from .deck import active_deck


def slide_list(text):
    return {int(n) for n in text.split(",")}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("ops", nargs="?", help="JSON file containing a list of operations")
    parser.add_argument("--reply", default="", help="short summary shown in the annotator")
    parser.add_argument("--revert", action="store_true")
    parser.add_argument("--snapshot", type=slide_list)
    parser.add_argument("--refresh", type=slide_list)
    args = parser.parse_args()

    deck = active_deck()
    if deck is None:
        sys.exit("還沒有開啟任何簡報。先執行：python -m app.open <檔案.pptx>")
    try:
        if args.revert:
            print("已退回，重新轉圖的頁面：", edit.revert(deck))
        elif args.snapshot:
            edit.snapshot(deck, args.snapshot)
            print("已備份。工作檔：", deck.working)
        elif args.refresh:
            edit.finish(deck, args.refresh, args.reply)
            print("已更新畫面：", sorted(args.refresh))
        elif args.ops:
            ops = json.loads(Path(args.ops).read_text(encoding="utf-8-sig"))
            changed = edit.apply_ops(deck, ops, args.reply)
            print("完成，已修改第", "、".join(map(str, changed)), "頁。工作檔：", deck.working)
        else:
            parser.print_help()
    except edit.EditError as exc:
        sys.exit(f"沒有任何修改。\n{exc}")


if __name__ == "__main__":
    main()
