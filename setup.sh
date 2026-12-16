#!/bin/sh
# Slide annotator setup for macOS (setup.ps1 is the Windows version).
#   ./setup.sh                                     asks which optional modules to install
#   ./setup.sh --voice breeze --punctuation yes    no questions
#   ./setup.sh --voice none --punctuation no       core only (smallest install)
#   ./setup.sh --voice remote --voice-url URL --voice-model qwen
#                                                  use a shared speech server (see server/asr);
#                                                  asks for the key, or reads it from
#                                                  SLIDE_ANNOTATOR_VOICE_KEY
# -Voice / -Punctuation (the setup.ps1 spelling) work too.
set -e
cd "$(dirname "$0")"
export PYTHONUTF8=1

voice=""
punctuation=""
voice_url=""
voice_model=""
while [ $# -gt 0 ]; do
    case "$1" in
        --voice|-Voice) voice="$2"; shift 2 ;;
        --punctuation|-Punctuation) punctuation="$2"; shift 2 ;;
        --voice-url|-VoiceUrl) voice_url="$2"; shift 2 ;;
        --voice-model|-VoiceModel) voice_model="$2"; shift 2 ;;
        *) echo "Unknown option: $1" >&2; exit 2 ;;
    esac
done
case "$voice" in breeze|turbo|small|remote|none|"") ;; *) echo "--voice must be breeze, turbo, small, remote or none" >&2; exit 2 ;; esac
case "$voice_model" in qwen|breeze|"") ;; *) echo "--voice-model must be qwen or breeze" >&2; exit 2 ;; esac
case "$punctuation" in yes|no|"") ;; *) echo "--punctuation must be yes or no" >&2; exit 2 ;; esac

python=".venv/bin/python"
if [ ! -x "$python" ]; then
    # Python 3.10 - 3.12. macOS's own python3 is 3.9, which is too old.
    base=""
    for candidate in python3.12 python3.11 python3.10; do
        if command -v "$candidate" >/dev/null 2>&1; then base="$candidate"; break; fi
    done
    if [ -n "$base" ]; then
        echo "Creating virtual environment (.venv) with $base..."
        "$base" -m venv .venv
    elif command -v uv >/dev/null 2>&1; then
        echo "Creating virtual environment (.venv) with uv (Python 3.12)..."
        uv venv --seed --python 3.12 .venv
    else
        echo "Python 3.10 - 3.12 is required: https://www.python.org/downloads/macos/" >&2
        echo "(or install uv: https://docs.astral.sh/uv/ and run this again)" >&2
        exit 1
    fi
fi

if [ ! -d "/Applications/Microsoft PowerPoint.app" ]; then
    echo "WARNING: Microsoft PowerPoint was not found in /Applications." >&2
    echo "         The slide annotator needs it to render slides." >&2
fi

"$python" -m pip --version >/dev/null 2>&1 || "$python" -m ensurepip --upgrade >/dev/null
"$python" -m pip install --quiet --upgrade pip
"$python" -m pip install --quiet -r requirements/core.txt

set --
[ -n "$voice" ] && set -- "$@" --voice "$voice"
[ -n "$punctuation" ] && set -- "$@" --punctuation "$punctuation"
[ -n "$voice_url" ] && set -- "$@" --voice-url "$voice_url"
[ -n "$voice_model" ] && set -- "$@" --voice-model "$voice_model"
"$python" -m app.setup_wizard "$@"
echo "To change the modules, run setup.sh again."
