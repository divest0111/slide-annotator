"""Checks and small tests for the desktop app's settings page (desktop/setup.html).

  python -m app.doctor check                     what is set up, as JSON
  python -m app.doctor powerpoint                only PowerPoint and what macOS lets this app do with it
  python -m app.doctor server                    is the annotator open, which deck, is a Claude waiting
                                                 (for Claude: never read config.json, it holds the speech key)
  python -m app.doctor render-test               render one sample slide with PowerPoint
  python -m app.doctor mic-test                  record 3 seconds and report the level
  python -m app.doctor voice-test URL MODEL      reach the speech server (key in SLIDE_ANNOTATOR_VOICE_KEY)
  python -m app.doctor addin install|remove      the PowerPoint add-in (macOS)
  python -m app.doctor lab-template PATH          copy the lab's template pptx into profile/lab/

The last line printed is "@@" followed by the result as JSON; lines before it are progress.
Nothing here changes config.json: installing goes through app.setup_wizard as before.
"""
import base64
import importlib.util
import json
import os
import plistlib
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from . import config, setup_wizard

MAC = sys.platform == "darwin"
POWERPOINT = Path("/Applications/Microsoft PowerPoint.app")

# Where the Claude Code installer puts `claude`; an app opened from Finder does not get the
# shell's PATH, so these are tried too.
CLAUDE_PLACES = [Path.home() / ".local" / "bin" / "claude", Path.home() / ".claude" / "local" / "claude",
                 Path("/opt/homebrew/bin/claude"), Path("/usr/local/bin/claude")]
if sys.platform == "win32":     # its Windows installer does not put this folder on PATH
    CLAUDE_PLACES = [Path.home() / ".local" / "bin" / "claude.exe"]


def result(data):
    print("@@" + json.dumps(data, ensure_ascii=False), flush=True)


def progress(text):
    print(text, flush=True)


# ---- checks ---------------------------------------------------------------------------
def machine():
    chip = setup_wizard.detect_apple_silicon()
    gpu = setup_wizard.detect_gpu()
    voice, punct = setup_wizard.recommend(gpu)
    return {"chip": chip[0] if chip else None, "memoryGB": round(chip[1]) if chip else None,
            "gpu": gpu[0] if gpu else None, "gpuGB": round(gpu[1]) if gpu else None,
            "recommend": voice, "recommendPunctuation": punct}


def file_version(path):
    """The version written in a Windows program file ("16.0.17328.20162"), or None."""
    import ctypes
    from ctypes import wintypes
    api = ctypes.WinDLL("version")
    size = api.GetFileVersionInfoSizeW(path, None)
    data = ctypes.create_string_buffer(size or 1)
    block, length = ctypes.c_void_p(), wintypes.UINT()
    if not (size and api.GetFileVersionInfoW(path, 0, size, data)
            and api.VerQueryValueW(data, "\\", ctypes.byref(block), ctypes.byref(length)) and length.value >= 16):
        return None
    # VS_FIXEDFILEINFO: signature, structure version, then the file version in two halves
    high, low = ctypes.cast(block, ctypes.POINTER(wintypes.DWORD * 4)).contents[2:4]
    return f"{high >> 16}.{high & 0xFFFF}.{low >> 16}.{low & 0xFFFF}"


def powerpoint_windows():
    """Windows asks no permission to use PowerPoint: only whether it is there, and its version.
    "There" is what render.ps1 needs: the name it starts PowerPoint by is registered."""
    import winreg
    try:
        winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, r"PowerPoint.Application\CLSID").Close()
    except OSError:
        return {"installed": False}
    info = {"installed": True, "version": None, "addin": None, "appData": None}
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                            r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\powerpnt.exe") as key:
            info["version"] = file_version(winreg.QueryValueEx(key, "")[0])
    except OSError:
        pass
    return info


def powerpoint():
    if sys.platform == "win32":
        return powerpoint_windows()
    if not MAC:
        return {"installed": None}
    if not POWERPOINT.exists():
        return {"installed": False}
    info = {"installed": True, "version": None, "addin": None, "appData": None}
    try:
        with open(POWERPOINT / "Contents" / "Info.plist", "rb") as f:
            info["version"] = plistlib.load(f).get("CFBundleShortVersionString")
    except OSError:
        pass
    from .mac import powerpoint as ppt
    # "取用其他 App 的資料": macOS asks (or refuses outright) before another app may touch
    # PowerPoint's folder (a copy of each deck goes there to be rendered) and Office's shared
    # folder (the add-in goes there). System Settings shows these as two switches under the app.
    # Only probed when PowerPoint has made its folders already.
    checks = []
    if ppt.CONTAINER.parent.exists():
        try:
            ppt.CONTAINER.mkdir(exist_ok=True)
            probe = ppt.CONTAINER / ".probe"
            probe.write_text("ok")
            probe.unlink()
            checks.append(True)
        except PermissionError:
            checks.append(False)
    office = None
    if ppt.OFFICE_GROUP.exists():
        try:
            os.listdir(ppt.OFFICE_GROUP)
            office = True
        except PermissionError:
            office = False
        checks.append(office)
    info["appData"] = all(checks) if checks else None
    try:
        info["addin"] = "blocked" if office is False else ppt.addin_state()
    except OSError:
        info["addin"] = "blocked"
    return info


def find_claude():
    found = shutil.which("claude")
    if found:
        return found
    return next((str(p) for p in CLAUDE_PLACES if p.exists()), None)


def claude():
    exe = find_claude()
    if not exe:
        return {"path": None, "loggedIn": False}
    try:
        done = subprocess.run([exe, "auth", "status"], capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=30)
        status = json.loads(done.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        status = {}
    return {"path": exe, "loggedIn": bool(status.get("loggedIn")),
            "method": status.get("authMethod"), "plan": status.get("subscriptionType")}


def voice():
    cfg = config.load()
    v, p = cfg["voice"], cfg["punctuation"]
    return {"name": v.get("name", "none") if v.get("enabled") else "none",
            "url": v.get("url"), "model": v.get("model"), "hasKey": bool(v.get("key")),
            "recorder": importlib.util.find_spec("sounddevice") is not None,
            "punctuation": bool(p.get("enabled"))}


def lab():
    from . import profile
    return {"template": profile.lab_template_path().exists(), "rules": profile.lab_rules_path().exists(),
            "folder": str(profile.LAB)}


def lab_template(source):
    """The lab's template: the base for new group meeting decks (see CLAUDE.md)."""
    from . import profile
    source = Path(source)
    if source.suffix.lower() not in (".pptx", ".potx"):
        return result({"ok": False, "error": "請選 .pptx 或 .potx 檔"})
    profile.LAB.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, profile.lab_template_path())
    result({"ok": True, **lab()})


def check():
    result({"machine": machine(), "powerpoint": powerpoint(), "voice": voice(), "claude": claude(),
            "lab": lab(), "keepVersions": config.load().get("keep_versions", 10),
            "platform": sys.platform, "root": str(config.ROOT)})


def sample_slide(path):
    """The slide the render test shows: in the app's colours, 16:9, saying it worked."""
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
    from pptx.oxml.ns import qn
    from pptx.util import Inches, Pt

    font = "PingFang TC" if MAC else "Microsoft JhengHei"
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
    slide = prs.slides.add_slide(prs.slide_layouts[6])            # blank

    def gradient(shape, stops, angle):
        shape.fill.gradient()
        shape.fill.gradient_angle = angle
        for stop, colour in zip(shape.fill.gradient_stops, stops):
            stop.color.rgb = RGBColor.from_string(colour)
        shape.line.fill.background()

    gradient(slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, prs.slide_width, prs.slide_height),
             ["EEF1FB", "E7E1FA"], 315)
    mark = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(5.92), Inches(1.85), Inches(1.5), Inches(1.5))
    mark.adjustments[0] = 0.24
    gradient(mark, ["7B93FF", "3D5AFE"], 315)
    mark.shadow.inherit = False

    def text(top, height, words, size, colour, bold=False, frame=None):
        box = frame or slide.shapes.add_textbox(Inches(1), top, Inches(11.333), height)
        tf = box.text_frame
        tf.word_wrap, tf.vertical_anchor = True, MSO_ANCHOR.MIDDLE
        para = tf.paragraphs[0]
        para.alignment = PP_ALIGN.CENTER
        run = para.add_run()
        run.text = words
        run.font.size, run.font.bold = Pt(size), bold
        run.font.color.rgb = RGBColor.from_string(colour)
        run.font.name = font
        run._r.get_or_add_rPr().get_or_add_latin()                  # Chinese needs the East Asian face too
        ea = run._r.rPr.find(qn("a:ea"))
        if ea is None:
            ea = run._r.rPr.makeelement(qn("a:ea"), {})
            run._r.rPr.append(ea)
        ea.set("typeface", font)

    text(None, None, "✓", 54, "FFFFFF", True, frame=mark)
    text(Inches(3.75), Inches(1.1), "可以轉圖了", 44, "101218", True)
    text(Inches(4.85), Inches(0.7), f"PowerPoint 能幫{config.APP}把投影片轉成圖片", 20, "5A5E6B")
    prs.save(path)


def render_test():
    """One slide through the same path as a real deck: launches PowerPoint hidden, installs the
    add-in, and makes macOS ask for the permissions it needs, at a moment the user expects it."""
    from .deck import render_mac, render_windows
    folder = Path(tempfile.mkdtemp(prefix="render-test-", dir=config.WORKSPACE))
    try:
        deck = folder / "sample.pptx"
        sample_slide(deck)
        progress("正在請 PowerPoint 轉一頁（第一次要等 PowerPoint 啟動）…")
        started = time.time()
        (render_mac if MAC else render_windows)(deck, folder / "out", [1])
        image = folder / "out" / "slide_001.png"
        result({"ok": True, "seconds": round(time.time() - started, 1),
                "image": "data:image/png;base64," + base64.b64encode(image.read_bytes()).decode()})
    except Exception as exc:
        known = getattr(exc, "settings", None)       # deck.RenderError: a cause it knows
        result({"ok": False, "error": str(exc) if known else "PowerPoint 沒有轉成功",
                "detail": getattr(exc, "detail", str(exc)[-1500:])})
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def mic_test(seconds=3):
    if importlib.util.find_spec("sounddevice") is None:
        return result({"ok": False, "error": "還沒裝錄音用的套件：先在上面選好語音並按「套用」。"})
    import numpy as np
    import sounddevice as sd
    try:        # a desktop PC often has none: say so, not "Error querying device -1"
        sd.query_devices(kind="input")
    except (sd.PortAudioError, ValueError):
        return result({"ok": False, "error": "找不到麥克風：接上麥克風（或有麥克風的耳機）後再試一次。"})
    try:
        progress(f"錄音 {seconds} 秒，請說幾個字…")
        audio = sd.rec(int(seconds * 16000), samplerate=16000, channels=1, dtype="int16")
        sd.wait()
    except Exception as exc:
        return result({"ok": False, "error": f"沒辦法打開麥克風：{exc}"})
    level = np.abs(audio.astype(np.float32)) / 32768
    peak, rms = float(level.max()), float(np.sqrt(np.mean(level ** 2)))
    # A refused microphone records silence (all zeros) instead of failing.
    result({"ok": peak > 0.02, "peak": round(peak, 3), "rms": round(rms, 4),
            "device": sd.query_devices(kind="input")["name"]})


def voice_test(url, model):
    from .plugins.remote_voice import RemoteVoice
    server = RemoteVoice(url, os.environ.get("SLIDE_ANNOTATOR_VOICE_KEY", ""), model)
    if not server.reachable():
        return result({"ok": False, "reachable": False,
                       "error": "連不上語音伺服器（可能要先連上它所在的網路或 VPN）。"})
    try:
        server.check()
    except RuntimeError as exc:
        return result({"ok": False, "reachable": True, "error": str(exc)})
    result({"ok": True})


def addin(action):
    from .mac import powerpoint as ppt
    try:
        if action == "install":
            (ppt.CONTAINER / "addin.refused").unlink(missing_ok=True)
            ok = ppt.install_addin()
        else:
            ppt.remove_addin()
            ok = True
        result({"ok": ok, "addin": ppt.addin_state()})
    except Exception as exc:
        result({"ok": False, "error": str(exc)})




def alive(pid):
    """Whether a process with this id is running."""
    if sys.platform != "win32":
        try:
            os.kill(pid, 0)
        except OSError:
            return False
        return True
    # Windows has no signal 0: os.kill(pid, 0) there sends Ctrl-C to a console group, and fails
    # for a process of another console. Ask for the process itself instead.
    import ctypes
    from ctypes import wintypes
    QUERY_LIMITED, STILL_ACTIVE = 0x1000, 259
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.OpenProcess(QUERY_LIMITED, False, pid)
    if not handle:
        return False
    try:
        code = wintypes.DWORD()
        return bool(kernel.GetExitCodeProcess(handle, ctypes.byref(code))) and code.value == STILL_ACTIVE
    finally:
        kernel.CloseHandle(handle)


def server():
    """Is the annotator open, which deck, is a Claude waiting? Nothing secret from config.json.
    The open app leaves a marker with its program's process (app.bridge)."""
    from .bridge import RUNNING
    from .deck import active_deck
    from .wait import HEARTBEAT
    try:
        running = alive(int(json.loads(RUNNING.read_text(encoding="utf-8"))["pid"]))
    except (OSError, ValueError, KeyError, TypeError):
        running = False
    if not running:
        return print(json.dumps({"running": False}, ensure_ascii=False))
    deck = active_deck()
    try:
        waiting = time.time() - float(HEARTBEAT.read_text()) < 5
    except (OSError, ValueError):
        waiting = False
    print(json.dumps({"running": True, "deck": deck.working.name if deck else None,
                      "source": deck.state.get("source") if deck else None, "claudeWaiting": waiting},
                     ensure_ascii=False))


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    config.WORKSPACE.mkdir(exist_ok=True)
    args = sys.argv[1:] or ["check"]
    if args[0] == "check":
        check()
    elif args[0] == "powerpoint":
        result(powerpoint())
    elif args[0] == "server":
        server()
    elif args[0] == "render-test":
        render_test()
    elif args[0] == "mic-test":
        mic_test()
    elif args[0] == "voice-test" and len(args) == 3:
        voice_test(args[1], args[2])
    elif args[0] == "addin" and len(args) == 2 and args[1] in ("install", "remove") and MAC:
        addin(args[1])
    elif args[0] == "lab-template" and len(args) == 2:
        lab_template(args[1])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
