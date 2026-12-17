"""Paths and the per-machine config written by setup (config.json)."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BRAND = json.loads((Path(__file__).with_name("brand.json")).read_text(encoding="utf-8"))
APP = BRAND["name"]             # the app's name for messages; change it in brand.json only
TITLE = f"{APP} {BRAND['english']}"     # as a window's title shows it: both names
CONFIG_PATH = ROOT / "config.json"
MODELS = ROOT / "models"
WORKSPACE = ROOT / "workspace"

DEFAULT = {
    "port": 8765,
    "keep_versions": 10,        # earlier versions kept in old_versions/ next to each presentation
    # Optional modules. Each one can be turned off without touching the others.
    "voice": {"enabled": False, "name": "none", "model_dir": None},
    "punctuation": {"enabled": False, "model": None},
}


def load():
    cfg = json.loads(json.dumps(DEFAULT))
    if CONFIG_PATH.exists():
        cfg.update(json.loads(CONFIG_PATH.read_text(encoding="utf-8")))
    return cfg


def save(cfg):
    CONFIG_PATH.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")


def resolve(relative):
    """config.json stores paths relative to the project so the folder can move."""
    return ROOT / relative
