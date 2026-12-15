#!/bin/sh
# Open the annotator in your browser (macOS; start.ps1 is the Windows version).
#   ./start.sh                        show the last deck
#   ./start.sh ~/path/slides.pptx     open this deck
#   ./start.sh --auto                 run Claude Code in the background for every submission
# -Auto (the start.ps1 spelling) works too.
set -e
deck=""
auto=""
while [ $# -gt 0 ]; do
    case "$1" in
        --auto|-Auto) auto="--auto"; shift ;;
        -*) echo "Unknown option: $1" >&2; exit 2 ;;
        *) deck="$1"; shift ;;
    esac
done
if [ -n "$deck" ]; then
    [ -f "$deck" ] || { echo "File not found: $deck" >&2; exit 1; }
    deck="$(cd "$(dirname "$deck")" && pwd)/$(basename "$deck")"
fi
cd "$(dirname "$0")"
python=".venv/bin/python"
[ -x "$python" ] || { echo "Not installed yet. Run ./setup.sh first." >&2; exit 1; }
set -- -X utf8 -m app.server --browser
[ -n "$deck" ] && set -- "$@" --deck "$deck"
[ -n "$auto" ] && set -- "$@" "$auto"
exec "$python" "$@"
