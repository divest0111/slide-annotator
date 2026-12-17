"""Drive Microsoft PowerPoint for Mac: the Mac counterpart of app/render.ps1.

PowerPoint for Mac has no COM and cannot open a file without a window, so:

- the code of render.ps1 runs as a VBA macro (SlideAnnotator.bas), called with
  AppleScript's `run VB macro`;
- the macro is installed as an add-in in Office's startup folder, which PowerPoint loads
  every time it starts without asking about macros (the macro setting stays as it is);
- PowerPoint is kept hidden (like Cmd+H) while it renders, so nothing shows on screen;
- PowerPoint is sandboxed, so the deck is copied into its container before rendering.

Where the add-in cannot be used (no startup folder, or this PowerPoint refuses it), the
macro is opened as a macro-enabled file instead. PowerPoint then asks the user to enable
the macros once each time it starts, and is brought forward for that question only.

Unlike render.ps1, PowerPoint is left running (hidden) after rendering, which keeps the
next render fast. Quit it any time; it is started again hidden.
"""
import fcntl
import hashlib
import json
import plistlib
import re
import shutil
import subprocess
import time
import uuid
import zipfile
from contextlib import contextmanager
from pathlib import Path

from lxml import etree

from .. import config

BUNDLE_ID = "com.microsoft.Powerpoint"
APP_PATH = Path("/Applications/Microsoft PowerPoint.app")
CONTAINER = Path.home() / "Library" / "Containers" / BUNDLE_ID / "Data" / "slide-annotator"
OFFICE_GROUP = Path.home() / "Library" / "Group Containers" / "UBF8T346G9.Office"
ADDIN_NAME = "SlideAnnotator.ppam"
HOST_NAME = "SlideAnnotatorMacros.pptm"
MODULE = Path(__file__).with_name("SlideAnnotator.bas")
MODULE_VERSION = int(re.search(r"MODULE_VERSION As Long = (\d+)", MODULE.read_text("ascii")).group(1))
RENDER_TIMEOUT = 900        # seconds for one SA_Render call
PROMPT_TIMEOUT = 300        # seconds to wait for the user to answer the macro prompt


class PowerPointError(RuntimeError):
    pass


# ---- talking to PowerPoint ---------------------------------------------------

def _osascript(script, *args, language="AppleScript", timeout=120):
    try:
        done = subprocess.run(["osascript", "-l", language, "-e", script, *args],
                              capture_output=True, text=True, encoding="utf-8",
                              errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired:
        raise PowerPointError("PowerPoint 沒有回應（逾時）。") from None
    if done.returncode != 0:
        message = done.stderr.strip()
        if "-1743" in message:
            raise PowerPointError(
                "macOS 不允許控制 PowerPoint：請到「系統設定 > 隱私權與安全性 > 自動化」，"
                f"允許執行{config.APP}的程式（終端機等）控制 Microsoft PowerPoint。")
        raise PowerPointError(message or f"osascript exit {done.returncode}")
    return done.stdout.strip()


_STATUS_JS = """
ObjC.import("AppKit");
var a = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("%s");
var r = {running: a.count > 0, hidden: false, active: false, presentations: []};
if (r.running) {
    r.hidden = a.objectAtIndex(0).isHidden;
    r.active = a.objectAtIndex(0).isActive;
    r.presentations = Application("Microsoft PowerPoint").presentations.fullName() || [];
}
JSON.stringify(r);
""" % BUNDLE_ID

_HIDE_JS = """
ObjC.import("AppKit");
var a = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("%s");
if (a.count > 0) { a.objectAtIndex(0).hide; }
"ok";
""" % BUNDLE_ID


_RUNNING_JS = """
ObjC.import("AppKit");
String($.NSRunningApplication.runningApplicationsWithBundleIdentifier("%s").count > 0);
""" % BUNDLE_ID


def running():
    """Asks macOS, not PowerPoint: an Apple event sent to a PowerPoint that is quitting
    starts it again."""
    return _osascript(_RUNNING_JS, language="JavaScript") == "true"


def status():
    """{'running', 'hidden', 'active', 'presentations'}; asking does not start PowerPoint.

    presentations: full names (POSIX paths, or URLs for cloud files) of the open files.
    """
    state = json.loads(_osascript(_STATUS_JS, language="JavaScript"))
    state["presentations"] = state.get("presentations") or []     # null when none is open
    return state


def hide():
    _osascript(_HIDE_JS, language="JavaScript")


def activate():
    _osascript('tell application id "%s" to activate' % BUNDLE_ID)


def launch_hidden(document=None):
    """Start PowerPoint without showing it or taking the focus, optionally opening a file.

    Opening a file in a PowerPoint that is already running brings it to the front (AppleScript
    "open" and "open -g" alike); opening it as PowerPoint starts hidden does not.
    """
    command = ["open", "-j", "-g", "-b", BUNDLE_ID, *([str(document)] if document else [])]
    subprocess.run(command, check=True, timeout=60)
    started = time.time()
    deadline = started + 90
    asked_again = False
    while True:
        try:
            state = status()            # answers only once PowerPoint has finished starting
            if state["running"] and (document is None or str(document) in state["presentations"]):
                return
            if not state["running"] and not asked_again and time.time() - started > 5:
                # "open" can land on a PowerPoint that was still quitting and start nothing.
                subprocess.run(command, check=True, timeout=60)
                asked_again = True
        except PowerPointError:
            pass
        if time.time() > deadline:
            raise PowerPointError("PowerPoint 啟動逾時。")
        time.sleep(1)


def quit_app():
    _osascript('tell application id "%s" to quit saving no' % BUNDLE_ID)
    deadline = time.time() + 60
    while running():
        if time.time() > deadline:
            raise PowerPointError("PowerPoint 沒有結束。")
        time.sleep(0.5)
    time.sleep(1.5)             # starting it again right away can fail


def run_macro(name, *params, timeout=RENDER_TIMEOUT):
    script = """
    on run argv
        tell application "Microsoft PowerPoint"
            with timeout of %d seconds
                set r to run VB macro macro name (item 1 of argv) list of parameters (rest of argv)
            end timeout
        end tell
        return r as text
    end run""" % timeout
    return _osascript(script, name, *params, timeout=timeout + 30)


def is_open(path):
    """True when PowerPoint has this file open.

    PowerPoint for Mac does not lock the files it has open, so saving over one would
    succeed and PowerPoint would later write its own copy back over the edit.
    """
    path = Path(path).resolve()
    for full_name in status()["presentations"]:
        if full_name.startswith("/"):
            if Path(full_name).resolve() == path:
                return True
        elif full_name.rstrip("/").rsplit("/", 1)[-1] == path.name:
            return True         # a cloud document: only its name can be compared
    return False


# ---- the macros: an add-in, or a macro-enabled file ---------------------------------

def _source_digest():
    return hashlib.sha1(MODULE.read_bytes()).hexdigest()


def _build(out_path):
    """Write SlideAnnotator.bas as a macro-enabled file: .ppam (add-in) or .pptm."""
    from pptx import Presentation
    from .vbaproject import build_package
    CONTAINER.mkdir(parents=True, exist_ok=True)
    base = CONTAINER / "macro_base.pptx"
    Presentation().save(base)
    try:
        build_package(base, out_path, [("SlideAnnotator", MODULE.read_text("ascii"))])
    finally:
        base.unlink()


def _macro_version(wait=0):
    """The version of the loaded macros; None when they do not answer within `wait` seconds
    (not loaded, macros disabled, or an older module)."""
    deadline = time.time() + wait
    while True:
        try:
            return int(run_macro("SA_Version", timeout=30))
        except (PowerPointError, ValueError):
            pass
        if time.time() >= deadline:
            return None
        time.sleep(1)


# The add-in. PowerPoint loads every add-in in Office's startup folder when it starts, and
# does not ask about the macros in them.

def _addin_path():
    folders = sorted(OFFICE_GROUP.glob("User Content*/Startup*/PowerPoint"))
    return folders[0] / ADDIN_NAME if folders else None


def _addin_key():
    """What a refusal is remembered for: this PowerPoint version and these macros."""
    try:
        with open(APP_PATH / "Contents" / "Info.plist", "rb") as f:
            version = plistlib.load(f).get("CFBundleShortVersionString", "")
    except OSError:
        version = ""
    return f"{version} {_source_digest()}"


def addin_state():
    """'current', 'outdated', 'missing', 'refused' (PowerPoint would not load it) or
    'unavailable' (no startup folder)."""
    path = _addin_path()
    refused = CONTAINER / "addin.refused"
    stamp = CONTAINER / "addin.sha1"
    if path is None:
        return "unavailable"
    if refused.exists() and refused.read_text() == _addin_key():
        return "refused"
    if not path.exists():
        return "missing"
    return "current" if stamp.exists() and stamp.read_text() == _source_digest() else "outdated"


def install_addin():
    """Put the current macros in the startup folder. True when they are there.

    A PowerPoint that is already running only loads them the next time it starts.
    """
    state = addin_state()
    if state == "current":
        return True
    if state in ("unavailable", "refused"):
        return False
    try:
        staged = CONTAINER / ADDIN_NAME
        _build(staged)
        shutil.move(str(staged), _addin_path())
    except OSError:
        return False            # macOS did not let this program write into Office's folder
    (CONTAINER / "addin.sha1").write_text(_source_digest())
    return True


def _unregister_addin():
    """Make PowerPoint forget the add-in. It remembers every add-in it has loaded, and says
    it cannot load it each time it starts once the file is gone."""
    script = """
    tell application "Microsoft PowerPoint"
        repeat with i from (count of add ins) to 1 by -1
            if name of add in i is "%s" then
                set loaded of add in i to false
                set registered of add in i to false
            end if
        end repeat
    end tell""" % Path(ADDIN_NAME).stem
    try:
        started = not running()
        if started:
            launch_hidden()
        _osascript(script, timeout=30)
        if started:
            quit_app()
    except PowerPointError:
        pass                    # PowerPoint is not answering (a message of its own is open)


def remove_addin(refused=False):
    """Take the add-in out again. refused: PowerPoint would not load it, so do not put it
    back until PowerPoint or the macros change."""
    path = _addin_path()
    if path is not None and path.exists():
        if not refused:
            _unregister_addin()
        path.unlink()
    (CONTAINER / "addin.sha1").unlink(missing_ok=True)
    if refused:
        CONTAINER.mkdir(parents=True, exist_ok=True)
        (CONTAINER / "addin.refused").write_text(_addin_key())
    else:
        (CONTAINER / "addin.refused").unlink(missing_ok=True)


def _restart_with_addin():
    """Restart PowerPoint hidden so it loads the add-in. False when it did not load it."""
    try:
        quit_app()
        launch_hidden()
        if _macro_version(wait=20) == MODULE_VERSION:
            return True
    except PowerPointError:
        remove_addin(refused=True)
        raise PowerPointError(f"PowerPoint 沒有載入{config.APP}的增益集，已經把它移除。"
                              "PowerPoint 有跳出訊息的話請按「確定」，然後再試一次。") from None
    remove_addin(refused=True)
    return False


# The macro-enabled file, for when the add-in cannot be used.

def _host_path():
    return CONTAINER / HOST_NAME


def _host_current():
    """True when the macro file was built from the current SlideAnnotator.bas."""
    stamp = CONTAINER / "host.sha1"
    return _host_path().exists() and stamp.exists() and stamp.read_text() == _source_digest()


def _build_host():
    """Write the macro-enabled file from SlideAnnotator.bas (only when the source changed)."""
    if _host_current():
        return
    _build(_host_path())
    (CONTAINER / "host.sha1").write_text(_source_digest())


def _close_host():
    script = """
    tell application "Microsoft PowerPoint"
        repeat with i from (count of presentations) to 1 by -1
            if name of presentation i is "%s" then close presentation i saving no
        end repeat
    end tell""" % HOST_NAME
    _osascript(script)


def macros_enabled():
    """True when PowerPoint runs macros without asking ("Enable all macros").

    Then the macro file loads silently. Otherwise PowerPoint asks once per launch.
    On the Mac this setting is shared by all Office apps: PowerPoint's preferences write it
    to com.microsoft.office, and a value in com.microsoft.Powerpoint alone is ignored.
    """
    done = subprocess.run(["defaults", "read", "com.microsoft.office", "VisualBasicMacroExecutionState"],
                          capture_output=True, text=True)
    return done.stdout.strip() == "EnabledWithoutWarnings"


def load_macros(keep_hidden, wait=0):
    """Make the current macros callable: the add-in if possible, else the macro file.

    wait: seconds to give a PowerPoint that has just started to finish loading the add-in.
    """
    presentations = status()["presentations"]
    own = [p for p in presentations if not p.startswith(str(CONTAINER))]
    if install_addin():
        if str(_host_path()) in presentations:
            _close_host()       # the same macros twice: which one runs would be a guess
            presentations = status()["presentations"]
        if _macro_version(wait) == MODULE_VERSION:
            return
        # PowerPoint started before the add-in was installed or updated. Restart it, unless
        # the user has presentations open in it: then use the macro file this time.
        if not own and _restart_with_addin():
            return
    elif _macro_version() == MODULE_VERSION:
        return                  # the macro file is open and current
    load_host(keep_hidden, presentations)


def load_host(keep_hidden, presentations):
    """Open the current macros as a file in PowerPoint, enabled. PowerPoint may ask the user first."""
    own = [p for p in presentations if not p.startswith(str(CONTAINER))]
    if keep_hidden and not own and macros_enabled():
        # Nothing of the user's is open: restart PowerPoint hidden with the macros, which
        # shows nothing, instead of opening them in the running PowerPoint, which shows it.
        quit_app()
        _build_host()
        launch_hidden(_host_path())
        if _macro_version() == MODULE_VERSION:
            return
    if str(_host_path()) in presentations:
        _close_host()           # macros were disabled, or the module is out of date
    _build_host()
    if not macros_enabled():
        print("請在 PowerPoint 跳出的視窗按「啟用巨集」（每次 PowerPoint 啟動後只問一次）。", flush=True)
        activate()              # the question must be visible
    script = """
    on run argv
        tell application "Microsoft PowerPoint"
            with timeout of %d seconds
                open POSIX file (item 1 of argv)
            end timeout
        end tell
    end run""" % PROMPT_TIMEOUT
    try:
        _osascript(script, str(_host_path()), timeout=PROMPT_TIMEOUT + 30)
    finally:
        if keep_hidden:
            hide()
    if _macro_version() != MODULE_VERSION:
        _close_host()
        raise PowerPointError("PowerPoint 的巨集沒有啟用，所以沒辦法渲染。"
                              "請再試一次，PowerPoint 問的時候按「啟用巨集」。")


# ---- rendering -------------------------------------------------------------------

@contextmanager
def _exclusive():
    """One render at a time, across processes (the server and app.apply both render)."""
    CONTAINER.mkdir(parents=True, exist_ok=True)
    with open(CONTAINER / "render.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def render(deck, out_dir, slides=None, width=1600):
    """Same output as render.ps1: out_dir/slide_%03d.png and out_dir/geometry_part.json."""
    if not APP_PATH.exists():
        raise PowerPointError(f"找不到 Microsoft PowerPoint（{APP_PATH}）。{config.APP}需要它來渲染投影片。")
    out_dir = Path(out_dir)
    with _exclusive():
        state = status()
        started = not state["running"]
        if started:
            if not install_addin() and macros_enabled():
                _build_host()
                launch_hidden(_host_path())     # opens the macro file too, showing nothing
            else:
                launch_hidden()                 # loads the add-in, if it is installed
            state = {**status(), "hidden": False}
        own = [p for p in state["presentations"] if not p.startswith(str(CONTAINER))]
        # Hide PowerPoint unless the user is working in it with presentations of their own.
        keep_hidden = started or state["hidden"] or not own
        if keep_hidden and not state["hidden"]:
            hide()
        if started:
            load_macros(keep_hidden, wait=20)

        job = CONTAINER / "jobs" / uuid.uuid4().hex
        out = job / "out"
        out.mkdir(parents=True)
        try:
            source = job / "render_input.pptx"
            shutil.copyfile(deck, source)
            args = (str(source), str(out), ",".join(str(n) for n in sorted(slides or [])),
                    str(width), "" if keep_hidden else "minimize", str(MODULE_VERSION))
            try:
                result = run_macro("SA_Render", *args)
            except PowerPointError:
                result = None   # macros disabled, or an older module without this signature
            if result not in ("0", "1"):
                load_macros(keep_hidden)
                result = run_macro("SA_Render", *args)
            part_path = out / "geometry_part.json"
            if result != "0" or not part_path.exists():
                error = out / "render_error.txt"
                detail = error.read_text(errors="replace") if error.exists() else f"SA_Render returned {result!r}"
                raise PowerPointError(detail)
            part = json.loads(part_path.read_text(encoding="utf-8"))
            restore_names(part, source)
            out_dir.mkdir(parents=True, exist_ok=True)
            for png in out.glob("slide_*.png"):
                shutil.move(str(png), out_dir / png.name)
            (out_dir / "geometry_part.json").write_text(
                json.dumps(part, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        finally:
            shutil.rmtree(job, ignore_errors=True)
            if keep_hidden:
                hide()


# ---- shape names -------------------------------------------------------------------

P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
R_ID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


def restore_names(part, pptx):
    """PowerPoint for Mac translates default shape names ("表格 32" becomes "Table 32").

    Put back the names stored in the file, matched by shape id, as Windows reports them.
    """
    with zipfile.ZipFile(pptx) as z:
        rels = etree.fromstring(z.read("ppt/_rels/presentation.xml.rels"))
        targets = {r.get("Id"): r.get("Target") for r in rels}
        listed = etree.fromstring(z.read("ppt/presentation.xml")).find(f"{P}sldIdLst")
        order = [targets[s.get(R_ID)] for s in (listed if listed is not None else [])]
        for slide in part["slides"]:
            target = order[slide["n"] - 1]
            name = target.lstrip("/") if target.startswith("/") else "ppt/" + target
            tree = etree.fromstring(z.read(name))
            names = {int(e.get("id")): e.get("name") for e in tree.iter()
                     if isinstance(e.tag, str) and e.tag.endswith("}cNvPr") and e.get("id", "").isdigit()}
            for shape in slide["shapes"]:
                if names.get(shape["id"]) is not None:
                    shape["name"] = names[shape["id"]]


if __name__ == "__main__":
    # python -m app.mac.powerpoint [status | install-addin | remove-addin]
    import sys
    action = sys.argv[1] if len(sys.argv) > 1 else "status"
    if action == "install-addin":
        (CONTAINER / "addin.refused").unlink(missing_ok=True)
        install_addin()
    elif action == "remove-addin":
        remove_addin()
    elif action != "status":
        sys.exit("用法：python -m app.mac.powerpoint [status | install-addin | remove-addin]")
    print("增益集：%s（%s）" % (addin_state(), _addin_path()))
    print("巨集設定：%s" % ("啟用所有巨集" if macros_enabled() else "沒有全部啟用（預設）"))
