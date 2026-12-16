"""Auto mode: when the user presses 送出, run Claude Code in the background to make the edit.

Without it a chat session has to be open and waiting (see CLAUDE.md). With it the annotator
does the waiting itself and starts a one-shot `claude -p` for every submission:

  the app's settings › Claude › 自動模式   (the app then starts  python -m app.bridge --auto)

Each run is a fresh Claude Code session in this folder. It reads CLAUDE.md, the style files and
the report, and has no memory of earlier runs except what those files and memory.jsonl hold.
It costs usage like any other Claude Code session; --max-budget-usd caps one run.

Permissions: nobody can click "allow" in the background, so --permission-mode dontAsk refuses
everything that is not listed in ALLOWED_TOOLS. Note that "run the venv's python" is still
"run any Python code", so this limits what Claude reaches for, it is not a sandbox.
"""
import json
import os
import shutil
import subprocess
import sys
import time

from . import config, wait
from .deck import active_deck

DEFAULT_BUDGET = 2.0        # US dollars per run
TIMEOUT = 20 * 60           # seconds per run
LOG = config.WORKSPACE / "auto.log"
WINDOWS = sys.platform == "win32"
PRIVATE_BROWSER = config.ROOT / "app" / ("open_private.cmd" if WINDOWS else "open_private.sh")
PYTHON = ".venv/Scripts/python" if WINDOWS else ".venv/bin/python"     # as Claude types it in Bash

# Only these tools exist for the background run. PowerShell is left out on purpose: its prefix
# rules do not match the venv command, and Claude would try it first on Windows.
TOOLS = ["Read", "Glob", "Grep", "Edit", "Write", "Bash"]

ALLOWED_TOOLS = [
    "Read", "Glob", "Grep",
    "Edit(workspace/**)",             # also covers writing new files there
    *(["Bash(.venv/Scripts/python:*)", "Bash(.venv\\Scripts\\python:*)"] if WINDOWS
      else ["Bash(.venv/bin/python:*)"]),
]

PROMPT = """{app}（自動模式）收到使用者按下「送出」的意見。照 CLAUDE.md「收到意見後」處理：

- 報告裡已附上風格各層的最新內容。把操作寫成 workspace/ops-<簡報名稱>.json，用 app.apply 執行並附 --reply。
- 不要讀 config.json（裡面有金鑰）。
- 自動模式由外層程式負責等待下一則意見：不要執行 app.wait，不要另外啟動伺服器，不要開瀏覽器。
- 只改使用者指到的地方，不要執行和簡報無關的指令。
- 指令一律用 Bash，而且要直接以 `{python} -X utf8 -m ...` 開頭：不要在前面加 cd，
  不要用 && 或 ; 串接多個指令。其他形式的指令會被權限擋下。
- 意見真的看不出意思時不要猜著改，也不用執行 app.apply：用一兩句話說明你需要使用者補充什麼。

--- 使用者的意見 ---
""".replace("{python}", PYTHON).replace("{app}", config.APP)


def log(text):
    config.WORKSPACE.mkdir(exist_ok=True)
    with open(LOG, "a", encoding="utf-8", newline="\n") as f:
        f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {text}\n")


def say(text):
    print(f"[自動模式] {text}", flush=True)
    log(text)


def logged_in(exe):
    """The command line `claude` has its own login, separate from the desktop app's."""
    try:
        done = subprocess.run([exe, "auth", "status"], capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=30)
        return bool(json.loads(done.stdout).get("loggedIn"))
    except (OSError, ValueError, subprocess.SubprocessError):
        return False


def ensure_login(exe):
    """Log in through the browser if needed, so the user never has to type a command."""
    if logged_in(exe):
        return True
    if os.environ.get("SLIDE_ANNOTATOR_DESKTOP"):
        # The desktop app has no console to paste the code into: its settings page signs in.
        say(f"命令列的 claude 還沒登入：到「{config.APP} › 設定…」的 Claude 區塊按「登入」。")
        return False
    say("命令列的 claude 還沒登入（桌面 App 的登入不通用），正在開啟瀏覽器。")
    say("登入頁會開在無痕視窗，請選你平常用 Claude 桌面 App 的那個帳號（要有付費方案）。"
        "登入後頁面會給一串代碼，貼回這個視窗按 Enter。")
    try:        # inherits this console: if the browser cannot call back, the code can be pasted here
        # A private window: the browser's usual window may already be signed in to another account.
        env = {**os.environ, "BROWSER": str(PRIVATE_BROWSER)}
        subprocess.run([exe, "auth", "login"], timeout=10 * 60, env=env)
    except (OSError, subprocess.SubprocessError) as exc:
        log(f"claude auth login failed: {exc}")
    return logged_in(exe)


def rule_path(folder):
    """A folder the way a permission rule names an absolute path: "//" and the path from the root.
    Claude Code matches Windows paths in POSIX form, C:\\Users\\me as /c/Users/me."""
    posix = folder.as_posix()
    if WINDOWS and posix[1:2] == ":":
        posix = "/" + posix[0].lower() + posix[2:]
    return "/" + posix


def run_claude(exe, report, model, budget, deck=None):
    allowed = list(ALLOWED_TOOLS)
    extra = []
    if deck is not None:
        # The presentation's project folder: its paper and notes can be read, and only this
        # presentation's own records written ("//" = an absolute path in a permission rule).
        extra = ["--add-dir", str(deck.working.parent)]
        allowed.append(f"Edit({rule_path(deck.notes_dir)}/**)")
    command = [exe, "-p", "--permission-mode", "dontAsk", "--max-budget-usd", str(budget), *extra,
               "--tools", *TOOLS, "--allowedTools", *allowed]
    if model:
        command += ["--model", model]
    # The prompt goes through stdin: a long report would not survive a command line.
    return subprocess.run(command, input=PROMPT + report, cwd=config.ROOT, capture_output=True,
                          text=True, encoding="utf-8", errors="replace", timeout=TIMEOUT)


def settle(deck, version_before, note):
    """Close what Claude left half-done so the page does not say 修改中 forever."""
    state = deck.state
    for path, sub in deck.submissions():
        if sub["status"] == "read":
            sub["status"] = "done"
            wait.write_json(path, sub)
    if state.get("version") == version_before and note:     # Claude changed nothing: show why
        state["reply"] = note
        state["changed"], state["changes"] = [], []
        state["version"] += 1
        deck.save_state(state)


def handle(exe, report, model, budget):
    deck = active_deck()
    version_before = deck.state.get("version") if deck else None
    started = time.time()
    say("收到意見，交給 Claude 處理…")
    log("report:\n" + report)
    try:
        done = run_claude(exe, report, model, budget, deck)
        answer = (done.stdout or "").strip()
        if done.returncode != 0 and "Not logged in" in answer:
            log("claude is not logged in")
            note = "自動修改沒辦法執行：命令列的 claude 登入已失效。關掉 App 重開一次就會重新登入。"
        elif done.returncode != 0:
            detail = (done.stderr or answer)[-300:].strip()
            log(f"claude exit {done.returncode}\nstdout:\n{done.stdout}\nstderr:\n{done.stderr}")
            note = f"自動修改失敗（{detail or '沒有錯誤訊息'}）。詳見 workspace/auto.log"
        else:
            log("claude answer:\n" + answer)
            note = answer[:300]
    except subprocess.TimeoutExpired:
        note = "自動修改超過時間限制，已中止。"
        log(note)
    except OSError as exc:
        note = f"沒辦法啟動 claude：{exc}"
        log(note)
    if deck:
        settle(deck, version_before, note)
    say(f"處理完畢（{time.time() - started:.0f} 秒）：{note[:80]}")


def run(model=None, budget=DEFAULT_BUDGET, stop=None):
    """Wait for submissions forever. Returns when the annotator is closed or another listener takes over."""
    exe = shutil.which("claude")
    if exe is None:
        say("找不到 claude 指令，自動模式沒有啟動。請先安裝 Claude Code，或改用聊天室。")
        return
    if not ensure_login(exe):
        say("沒有登入成功，自動模式沒有啟動。關掉 App 重開一次，或改用聊天室。")
        return
    say("已啟動：按「送出」後會自動交給 Claude 修改。")
    while True:
        kind, text = wait.listen(stop)
        if kind != "report":
            if text:
                say(text)
            return
        handle(exe, text, model, budget)


def main():
    import argparse
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Run Claude on every submission (the annotator must be running).")
    parser.add_argument("--model")
    parser.add_argument("--budget", type=float, default=DEFAULT_BUDGET)
    args = parser.parse_args()
    config.WORKSPACE.mkdir(exist_ok=True)
    run(args.model, args.budget)


if __name__ == "__main__":
    main()
