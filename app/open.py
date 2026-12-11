"""Choose which deck the annotator shows:  python -m app.open <file.pptx>"""
import sys

from .deck import open_deck
from .wait import CLOSED


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) != 2:
        sys.exit("用法：python -m app.open <檔案.pptx>")
    deck = open_deck(sys.argv[1])
    CLOSED.unlink(missing_ok=True)      # opening a deck means the annotator is in use again
    print("已開啟：", deck.working)
    print("頁數：", deck.geometry["count"])


if __name__ == "__main__":
    main()
