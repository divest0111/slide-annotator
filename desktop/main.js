"use strict";
// Desktop shell for the slide annotator.
// It starts the Python program (app.bridge) as its child and shows its page in a window. The page's
// requests reach the program over a pipe, not a port: nothing listens on the network. Rendering,
// editing and voice all stay in the Python program. A released app carries that program and uv (stage/, see
// scripts/stage.mjs): on first start it copies the program to a folder of the user's and the
// settings page (setup.html) makes its Python environment there with uv, then installs and checks
// the rest through app.setup_wizard and app.doctor, the same commands the terminal way uses.
// Started from a checkout (npm start) it runs that checkout instead.
const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, protocol, shell } = require("electron");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MAC = process.platform === "darwin";
const WIN = process.platform === "win32";
const POWERPOINT = "/Applications/Microsoft PowerPoint.app";    // the path app/mac/powerpoint.py uses
const START_TIMEOUT = 30000;      // ms the backend gets to answer
const LOG_LINES = 40;             // backend output kept for the error screen
const PRIVACY_PANES = ["FilesAndFolders", "Automation", "Microphone"];

let win = null;
let settingsWin = null;   // the 設定 window
let home = null;          // the checkout whose backend this app runs
let backend = null;       // {child, ask}: the Python program and how to send it a request
let status = null;        // what status.html shows while the annotator page is not up
let pageReady = false;    // the annotator page is loaded and can take openDeckPath()
let pendingDeck = null;   // a deck asked for before the page was ready
let launched = false;     // the program has started once since the app was opened
let quitting = false;
let task = null;          // the install or test the settings page is running
let login = null;         // `claude auth login` while it waits for the user

const delay = (ms, value) => new Promise((resolve) => setTimeout(resolve, ms, value));

// The app's name, from the program's app/brand.json (the one place it is written). Set before
// anything asks for app.name or the settings folder.
const BRAND = JSON.parse(fs.readFileSync(app.isPackaged
  ? path.join(process.resourcesPath, "program", "app", "brand.json")
  : path.join(__dirname, "..", "app", "brand.json"), "utf8"));
const APP = BRAND.name;
const TITLE = `${APP} ${BRAND.english}`;     // as a window's title shows it: both names
app.setName(APP);
app.setAboutPanelOptions({ applicationName: TITLE });
const python = () => (WIN ? path.join(home, ".venv", "Scripts", "python.exe") : path.join(home, ".venv", "bin", "python"));
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

// ---- settings (window size, chosen checkout, auto mode) -------------------------
const settingsPath = () => path.join(app.getPath("userData"), "settings.json");
const settings = () => readJson(settingsPath()) || {};

function saveSettings(change) {
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify({ ...settings(), ...change }, null, 2));
}

// The program this app carries (a release), and where it keeps the user's copy of it: the
// copy also holds .venv, config.json, workspace/ and profile/, and is the folder a Claude chat
// opens. An ASCII path, for PowerShell 5.1 on Windows.
const bundled = () => (app.isPackaged ? path.join(process.resourcesPath, "program") : null);
const installHome = () => path.join(app.getPath("appData"), "slide-annotator");
let programUpdated = false;     // the copy was just refreshed: reinstall the core packages

// Which program to run: SLIDE_ANNOTATOR_HOME, then a checkout chosen in the settings, then the
// app's own copy (a release), or the checkout this app sits in (npm start).
// A folder holds the program if it has the program's entry point (what the app starts).
const isProgram = (dir) => Boolean(dir) && fs.existsSync(path.join(dir, "app", "bridge.py"));

function findHome() {
  for (const dir of [process.env.SLIDE_ANNOTATOR_HOME, settings().home]) {
    if (isProgram(dir)) return fs.realpathSync(dir);
  }
  if (bundled() && fs.existsSync(bundled())) {
    syncProgram(bundled(), installHome());
    return installHome();
  }
  const checkout = path.join(__dirname, "..");
  return !app.isPackaged && isProgram(checkout) ? fs.realpathSync(checkout) : null;
}

// Copies the carried program over the user's copy when it changed (a new release). app/ and
// requirements/ are replaced whole; the user's files (.venv, config.json, workspace/, profile/,
// models/, other files under .claude/) are never touched.
function syncProgram(source, target) {
  const want = fs.readFileSync(path.join(source, ".bundle"), "utf8");
  let have = "";
  try {
    have = fs.readFileSync(path.join(target, ".bundle"), "utf8");
  } catch {
    // first start
  }
  if (want === have) return;
  fs.mkdirSync(target, { recursive: true });
  for (const name of fs.readdirSync(source)) {
    if (name === ".bundle") continue;
    if (["app", "requirements"].includes(name)) fs.rmSync(path.join(target, name), { recursive: true, force: true });
    fs.cpSync(path.join(source, name), path.join(target, name), { recursive: true });
  }
  fs.writeFileSync(path.join(target, ".bundle"), want);
  programUpdated = Boolean(have);
}

// uv, which makes the Python environment and fetches Python itself: the app's own, or one on PATH.
function uvPath() {
  const own = bundled() && path.join(process.resourcesPath, "bin", WIN ? "uv.exe" : "uv");
  return own && fs.existsSync(own) ? own : onPath(WIN ? ["uv.exe"] : ["uv"]);
}

// The lab's defaults for the settings page (desktop/lab.json, part of the app):
// {"voice": {"url": "...", "model": "qwen"}}. Never a key: the app is downloaded from GitHub.
function lab() {
  const file = app.isPackaged ? path.join(process.resourcesPath, "lab.json") : path.join(__dirname, "lab.json");
  return readJson(file) || {};
}

// An app opened from Finder gets a bare PATH; the login shell's finds uv, Homebrew and claude.
let shellPath = null;
function loginPath() {
  if (shellPath) return shellPath;
  if (WIN) {
    // Windows gives every app the user's PATH already. Claude Code's installer puts claude.exe
    // in ~/.local/bin and leaves adding that folder to PATH to the user, so it is added here.
    const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
    const local = path.join(os.homedir(), ".local", "bin");
    if (!dirs.some((dir) => dir.toLowerCase() === local.toLowerCase())) dirs.push(local);
    return (shellPath = dirs.join(path.delimiter));
  }
  if (!MAC) return (shellPath = process.env.PATH || "");
  let found = "";
  try {
    found = execFileSync(process.env.SHELL || "/bin/zsh", ["-ilc", 'printf "\\n@@PATH@@%s" "$PATH"'],
                         { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] })
      .split("@@PATH@@").pop().trim();
  } catch {
    // a shell that prints or waits at login: the defaults below still find the usual places
  }
  const extra = [path.join(os.homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  const dirs = [...found.split(":"), ...(process.env.PATH || "").split(":"), ...extra].filter(Boolean);
  shellPath = [...new Set(dirs)].join(path.delimiter);
  return shellPath;
}

const childEnv = (extra = {}) => ({
  ...process.env, PATH: loginPath(), PYTHONUNBUFFERED: "1", SLIDE_ANNOTATOR_DESKTOP: "1", ...extra });

function onPath(names) {
  for (const dir of loginPath().split(path.delimiter)) {
    for (const name of names) {
      const file = path.join(dir, name);
      if (fs.existsSync(file)) return file;
    }
  }
  return null;
}

// ---- backend ------------------------------------------------------------------
// The page is served under the app's own scheme, slidepolish://app/ (from app/brand.json), so it
// loads and fetches exactly as in a browser tab; each request is handed to the Python program
// over its stdin and the answer read from its stdout (app/bridge.py describes the lines).
const SCHEME = BRAND.english.toLowerCase();
const PAGE = `${SCHEME}://app`;
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

function backendArgs() {
  const args = ["-X", "utf8", "-m", "app.bridge"];
  const { auto, autoModel } = settings();     // no budget: classmates use subscriptions, not API billing
  if (auto) {
    args.push("--auto");
    if (autoModel) args.push("--auto-model", autoModel);
  }
  return args;
}

// Starts the program and waits until it says it is ready.
async function connect() {
  let output = "";      // the last lines the program printed (stderr), for the error screen
  const fail = (message) => Object.assign(new Error(message), { output });
  // Opening the app starts with no presentation open (the page asks which one); starting the
  // program again later, for new settings, keeps the one that is open.
  const args = launched ? backendArgs() : [...backendArgs(), "--launch"];
  const child = spawn(python(), args, { cwd: home, env: childEnv(), stdio: ["pipe", "pipe", "pipe"] });
  const waiting = new Map();      // request id -> resolve
  let next = 1;
  let ready = null;
  const isReady = new Promise((resolve) => { ready = resolve; });
  let partial = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (text) => {
    const lines = (partial + text).split("\n");
    partial = lines.pop();
    for (const line of lines) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message.ready) ready();
      else {
        waiting.get(message.id)?.(message);
        waiting.delete(message.id);
      }
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (text) => {
    output = (output + text).split("\n").slice(-LOG_LINES).join("\n");
  });
  child.stdin.on("error", () => {});      // the program may be gone already
  let stopped = null;
  child.on("error", (error) => { stopped = error.message; });
  child.on("exit", (code, signal) => {
    stopped = `程式結束了（${signal || "exit " + code}）。`;
    for (const resolve of waiting.values()) resolve({ status: 503, type: "application/json", body: "" });
    waiting.clear();
    if (quitting || child.restarting || backend?.child !== child) return;     // while starting, connect() reports it
    backend = null;
    showStatus({ title: `${APP}意外停止了`, message: stopped, detail: output,
                 actions: [["retry", "重新啟動"], ["quit", "結束"]] });
  });

  // A request as the page would send it; resolves to the program's answer line.
  const ask = (method, pathname, query = "", body = null) => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode) return resolve({ status: 503, type: "application/json", body: "" });
    const id = next++;
    waiting.set(id, resolve);
    child.stdin.write(JSON.stringify({ id, method, path: pathname, query,
                                       body: body ? Buffer.from(body).toString("base64") : "" }) + "\n");
  });

  const deadline = Date.now() + START_TIMEOUT;
  while (Date.now() < deadline) {
    if (stopped) throw fail(stopped);
    if (await Promise.race([isReady.then(() => true), delay(150, false)])) {
      launched = true;
      return { child, ask };
    }
  }
  child.kill();
  throw fail(`程式 ${START_TIMEOUT / 1000} 秒內沒有回應。`);
}

// The page's requests (slidepolish://app/...), answered by the program. A file in the answer
// (a slide image, the page's own files) is read here, so it does not travel through the pipe.
function serveScheme() {
  protocol.handle(SCHEME, async (request) => {
    if (!backend) return new Response("", { status: 503 });
    const url = new URL(request.url);
    const body = ["GET", "HEAD"].includes(request.method) ? null : Buffer.from(await request.arrayBuffer());
    const answer = await backend.ask(request.method, url.pathname, url.search.slice(1), body);
    const headers = { "content-type": answer.type, "cache-control": "no-store" };
    if (answer.file) {
      try {
        return new Response(await fs.promises.readFile(answer.file), { status: answer.status, headers });
      } catch {
        return new Response("", { status: 404 });
      }
    }
    return new Response(Buffer.from(answer.body || "", "base64"), { status: answer.status, headers });
  });
}

// The program's own state (the deck, whether a Claude is listening), or null.
async function backendState() {
  if (!backend) return null;
  const answer = await backend.ask("GET", "/api/state");
  try {
    return answer.status === 200 ? JSON.parse(Buffer.from(answer.body, "base64").toString("utf8")) : null;
  } catch {
    return null;
  }
}

// Stops the program the way the page's 關閉 does, so an app.wait in a Claude chat stops too.
async function stopBackend() {
  const { child, ask } = backend;
  const gone = new Promise((resolve) => child.once("exit", resolve));
  await Promise.race([ask("POST", "/api/shutdown", "", "{}"), delay(2000)]);
  child.stdin.end();
  if (await Promise.race([gone, delay(3000, "late")]) === "late") {
    child.kill("SIGKILL");
    await gone;
  }
}

// New settings (voice, auto mode) take effect when the program starts again. Not through
// /api/shutdown: that would also tell a waiting Claude chat the annotator was closed.
async function restartBackend() {
  const child = backend?.child;
  if (!child) return;
  child.restarting = true;
  const gone = new Promise((resolve) => child.once("exit", resolve));
  child.stdin.end();
  child.kill("SIGTERM");
  if (await Promise.race([gone, delay(3000, "late")]) === "late") child.kill("SIGKILL");
  await gone;
  backend = null;
}

// ---- what the window shows ------------------------------------------------------
function showStatus(next) {
  status = next;
  pageReady = false;
  if (win) win.loadFile(path.join(__dirname, "status.html"));
}

// Before the first use: a short guide in the main window (nothing else to show yet). After that:
// settings in a window of its own, as on macOS (⌘,), opened at `pane` if given.
function showSetup(pane = "", extra = {}) {
  if (!installed() || !settings().setupDone) {
    pageReady = false;
    win?.loadFile(path.join(__dirname, "setup.html"), { query: { mode: "welcome" } });
    return win?.show();
  }
  const query = { ...(pane ? { pane } : {}), ...extra };
  if (settingsWin) {
    if (pane) settingsWin.loadFile(path.join(__dirname, "setup.html"), { query });
    return settingsWin.show();
  }
  // HIG (Settings, macOS): no minimize or zoom; the title names the pane (set by the page).
  settingsWin = new BrowserWindow({
    width: 700, height: 780, minWidth: 600, minHeight: 480, title: "設定", show: false,
    minimizable: false, maximizable: false, fullscreenable: false,
    webPreferences: { preload: path.join(__dirname, "preload.js") } });
  settingsWin.once("ready-to-show", () => settingsWin.show());
  settingsWin.on("closed", () => { settingsWin = null; });
  settingsWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  settingsWin.webContents.on("will-navigate", (event) => event.preventDefault());
  settingsWin.loadFile(path.join(__dirname, "setup.html"), { query });
}

// What the user pastes into a new Claude chat, in their own project folder or anywhere: just where
// the annotator's CLAUDE.md is. It explains everything, including how to find the deck that is open.
async function claudePrompt() {
  return `請先讀 ${path.join(home, "CLAUDE.md")}，照裡面的說明，用「${APP}」幫我改簡報。`;
}

async function copyPrompt() {
  if (!home) return;
  clipboard.writeText(await claudePrompt());
  openHelp(true);
}

// How to connect Claude: the settings window's Claude pane (the prompt, the steps, how it works).
// No window of its own, so there are never more than two. copied: the prompt was just copied.
function openHelp(copied = false) {
  if (home) showSetup("claude", copied ? { copied: "1" } : {});
}

const installed = () => fs.existsSync(python()) && fs.existsSync(path.join(home, "config.json"));

async function start() {
  showStatus({ title: `正在啟動${APP}…`, busy: true });
  home = findHome();
  if (!home) {
    return showStatus({
      title: `找不到${APP}的程式`,
      message: `找不到程式資料夾（裡面有 app 資料夾的 slide-annotator）。`,
      actions: [["chooseHome", "選擇資料夾…"], ["retry", "重試"]] });
  }
  const resigned = signatureChanged();
  if (resigned) forgetPermissions();
  if (!installed() || !settings().setupDone) return showSetup();
  if (programUpdated) {
    showStatus({ title: `正在更新${APP}…`, busy: true });
    const result = await installPackages();
    if (!result.ok) {
      return showStatus({ title: "無法更新套件", message: result.error, detail: result.output,
                          actions: [["retry", "重試"], ["setup", "打開設定"]] });
    }
    programUpdated = false;
  }
  if (MAC && !fs.existsSync(POWERPOINT)) {
    return showStatus({
      title: "找不到 Microsoft PowerPoint",
      message: `${APP}用 PowerPoint for Mac 把投影片轉成圖片。請先把它安裝到「應用程式」資料夾，再按「重試」。`,
      detail: POWERPOINT,
      actions: [["retry", "重試"], ["setup", "打開設定"]] });
  }
  try {
    backend = await connect();
  } catch (error) {
    return showStatus({ title: `無法啟動${APP}`, message: error.message, detail: error.output,
                        actions: [["retry", "重試"], ["setup", "打開設定"], ["quit", "結束"]] });
  }
  win.loadURL(`${PAGE}/`);
  if (resigned) checkPermissions();
}

// macOS records what it allowed this app against the app's signature. An ad hoc signature is the
// fingerprint of one build, so after an update the switches in System Settings still carry the
// old build's: macOS refuses the new one and turns them off again, however often they are
// turned on. So when the signature is not the one the app last ran with, macOS is made to
// forget what it recorded, and the switches it lists from then on are this build's.
// A signature that is the same for every build (a real certificate) never gets here.
const BUNDLE = path.join(process.resourcesPath || "", "..", "..");      // the .app, when packaged

function signatureChanged() {
  if (!MAC || !app.isPackaged) return false;
  let now;
  try {
    now = execFileSync("/usr/bin/codesign", ["-d", "-r-", BUNDLE], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return false;
  }
  const { signature, setupDone } = settings();
  if (now === signature) return false;
  saveSettings({ signature: now });
  // The first start on this Mac has nothing to forget. An app that was set up before the
  // signature was kept here has.
  return signature !== undefined || Boolean(setupDone);
}

function forgetPermissions() {
  try {
    const id = execFileSync("/usr/bin/defaults", ["read", path.join(BUNDLE, "Contents", "Info.plist"), "CFBundleIdentifier"],
                            { encoding: "utf8" }).trim();
    execFileSync("/usr/bin/tccutil", ["reset", "All", id]);
  } catch (error) {
    console.error(error.message);
  }
}

// After that: looking into PowerPoint's folder makes macOS list this build's switches (it does
// not ask for these). Refused, as it will be: the settings say what to do (PowerPoint pane),
// rather than the next render failing.
async function checkPermissions() {
  if ((await doctor("powerpoint")).appData === false) showSetup("powerpoint");
}

const ACTIONS = {
  retry: start,
  setup: showSetup,
  quit: () => app.quit(),
  chooseHome: async () => {
    const { filePaths } = await dialog.showOpenDialog(win, {
      title: "選擇 slide-annotator 資料夾", properties: ["openDirectory"] });
    if (filePaths.length) {
      saveSettings({ home: filePaths[0] });
      start();
    }
  },
};

// Hands the path to the page, which shows the progress and any error itself.
function openDeck(file) {
  if (path.extname(file).toLowerCase() !== ".pptx") return;
  if (!pageReady) {
    pendingDeck = file;
    return;
  }
  app.addRecentDocument(file);
  if (win.isMinimized()) win.restore();
  win.show();
  win.webContents.executeJavaScript(`openDeckPath(${JSON.stringify(file)})`).catch(console.error);
}

// Windows hands a file opened with the app (Open with, a .pptx dropped on its icon) to the
// program as an argument; macOS sends open-file instead. Returns that file's path, or null.
function deckArgument(argv, folder) {
  for (const arg of argv.slice(1)) {
    if (!/\.pptx$/i.test(arg)) continue;
    const file = path.resolve(folder || process.cwd(), arg);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

async function chooseDeck() {
  const { filePaths } = await dialog.showOpenDialog(win, {
    title: "開啟簡報", properties: ["openFile"],
    filters: [{ name: "PowerPoint 簡報", extensions: ["pptx"] }] });
  if (filePaths.length) openDeck(filePaths[0]);
}

// ---- settings page ---------------------------------------------------------------
// Output goes to every window; only the page that asked (settings, the guide) shows it.
const send = (channel, value) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send(channel, value));

// Runs a command for the settings page and shows its output there as it comes. A line that
// starts with "@@" is the command's result (app.doctor), as JSON.
function run(command, args, extraEnv = {}) {
  if (task) return Promise.resolve({ ok: false, error: "上一個動作還沒做完。" });
  return new Promise((resolve) => {
    let result = null;
    let tail = "";
    const child = spawn(command, args, { cwd: home, env: childEnv(extraEnv), stdio: ["ignore", "pipe", "pipe"] });
    task = child;
    const onLine = (line) => {
      if (line.startsWith("@@")) {
        try {
          result = JSON.parse(line.slice(2));
        } catch {
          // not ours
        }
      } else if (line.trim()) {
        tail = (tail + "\n" + line).split("\n").slice(-LOG_LINES).join("\n");
        send("setup-log", line);
      }
    };
    // Whole lines only: the result line (a rendered slide as base64) comes in many pieces.
    for (const stream of [child.stdout, child.stderr]) {
      let partial = "";
      stream.setEncoding("utf8");
      stream.on("data", (text) => {
        const lines = (partial + text).split(/\r?\n|\r/);
        partial = lines.pop();
        lines.forEach(onLine);
      });
      stream.on("end", () => partial && onLine(partial));
    }
    child.on("error", (error) => { task = null; resolve({ ok: false, error: error.message }); });
    child.on("close", (code) => {     // after the output is read to the end
      task = null;
      // No result line: the command stopped on an error of its own. Say so plainly; what it
      // printed goes along as detail for the page to show on request.
      resolve(result || (code === 0 ? { ok: true } : { ok: false, error: "沒有完成", detail: tail }));
    });
  });
}

const doctor = (...args) => run(python(), ["-X", "utf8", "-m", "app.doctor", ...args]);

// The speech server key, from the page, else the one config.json has.
function voiceKey(given) {
  return given || readJson(path.join(home, "config.json"))?.voice?.key || "";
}

async function setupState() {
  const env = {
    venv: fs.existsSync(python()), config: fs.existsSync(path.join(home, "config.json")),
    basePython: uvPath() || basePython(), bundled: home === installHome(),
  };
  const labVoice = lab().voice || {};
  const { auto = false, autoModel = "", setupDone = false } = settings();
  let check = null;
  if (env.venv) check = await doctor("check");
  return {
    home, env, check, platform: process.platform, powerpointPath: POWERPOINT,
    lab: { url: labVoice.url || "", model: labVoice.model || "qwen" },
    settings: { auto, autoModel, setupDone },
  };
}

const basePython = () => onPath(WIN ? ["python.exe"] : ["python3.12", "python3.11", "python3.10"]);
const installPackages = () => run(python(), ["-m", "pip", "install", "--disable-pip-version-check",
                                             "-r", path.join("requirements", "core.txt")]);

// What setup.sh / setup.ps1 do, the same on both systems: make .venv (with uv, which also fetches
// Python 3.12 into the program folder, or with a Python 3.10-3.12 already here), install the core
// packages, then let app.setup_wizard write config.json. An existing config.json keeps its voice
// settings: their packages are installed again into the new .venv.
async function installEnvironment() {
  if (!fs.existsSync(python())) {
    const uv = uvPath();
    const made = uv
      ? await run(uv, ["venv", "--seed", "--python", "3.12", ".venv"],
                  { UV_PYTHON_INSTALL_DIR: path.join(home, ".python"), UV_PYTHON_PREFERENCE: "only-managed" })
      : basePython() ? await run(basePython(), ["-m", "venv", ".venv"])
        : { ok: false, error: "找不到 uv 或 Python 3.10–3.12。" };
    if (!made.ok) return made;
  }
  const packages = await installPackages();
  if (!packages.ok) return packages;
  const cfg = readJson(path.join(home, "config.json"));
  const args = ["-X", "utf8", "-m", "app.setup_wizard", "--voice", "none", "--punctuation", "no"];
  const env = {};
  if (cfg?.voice?.enabled) {
    args[5] = cfg.voice.name;
    if (cfg.voice.url) {
      args.push("--voice-url", cfg.voice.url, "--voice-model", cfg.voice.model || "qwen");
      env.SLIDE_ANNOTATOR_VOICE_KEY = cfg.voice.key || "";
    }
  }
  if (cfg?.punctuation?.enabled) args[7] = "yes";
  return run(python(), args, env);
}

function applyVoice({ voice, url, model, key, punctuation }) {
  const args = ["-X", "utf8", "-m", "app.setup_wizard", "--voice", voice, "--punctuation", punctuation ? "yes" : "no"];
  if (voice === "remote") args.push("--voice-url", url, "--voice-model", model);
  // The key goes through the environment, so it never shows in a process list.
  return run(python(), args, { SLIDE_ANNOTATOR_VOICE_KEY: voice === "remote" ? voiceKey(key) : "" });
}

// `claude auth login` opens the sign-in page in a private window (app/open_private.sh) and may
// ask for the code the page shows; the settings page passes it on with "claude-code".
function claudeLogin(exe) {
  if (login) return Promise.resolve({ ok: false, error: "登入已經在進行中。" });
  return new Promise((resolve) => {
    // A claude installed with npm is claude.cmd on Windows, which only a shell can start.
    const viaShell = WIN && /\.(cmd|bat)$/i.test(exe);
    login = spawn(viaShell ? `"${exe}"` : exe, ["auth", "login"], {
      cwd: home, env: childEnv({ BROWSER: path.join(home, "app", WIN ? "open_private.cmd" : "open_private.sh") }),
      stdio: ["pipe", "pipe", "pipe"], shell: viaShell, windowsHide: true });
    for (const stream of [login.stdout, login.stderr]) {
      stream.setEncoding("utf8").on("data", (text) => {
        for (const line of text.split(/\r?\n|\r/)) if (line.trim()) send("setup-log", line);
      });
    }
    login.on("error", (error) => { login = null; resolve({ ok: false, error: error.message }); });
    login.on("exit", (code) => { login = null; resolve({ ok: code === 0 }); });
  });
}

const SETUP = {
  state: setupState,
  "install-env": installEnvironment,
  "voice-apply": async (params) => {
    const result = await applyVoice(params);
    if (result.ok && settings().setupDone) await restartProgram();
    return result;
  },
  "voice-test": ({ url, model, key }) => run(python(), ["-X", "utf8", "-m", "app.doctor", "voice-test", url, model],
                                            { SLIDE_ANNOTATOR_VOICE_KEY: voiceKey(key) }),
  "render-test": () => doctor("render-test"),
  "mic-test": () => doctor("mic-test"),
  "addin-install": () => doctor("addin", "install"),
  "addin-remove": () => doctor("addin", "remove"),
  prompt: async () => ({ text: await claudePrompt(),
                         deck: (await backendState())?.source || null }),
  "lab-template": async () => {
    const { filePaths } = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() || win, {
      title: "選擇實驗室的公版簡報", properties: ["openFile"],
      filters: [{ name: "PowerPoint 簡報或範本", extensions: ["pptx", "potx"] }] });
    return filePaths.length ? doctor("lab-template", filePaths[0]) : { ok: false, cancelled: true };
  },
  "keep-versions": ({ count }) => {
    const file = path.join(home, "config.json");
    const cfg = readJson(file);
    const n = Math.round(Number(count));
    if (!cfg || !(n >= 1 && n <= 200)) return { ok: false, error: "請填 1 到 200 之間的數字" };
    cfg.keep_versions = n;
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
    return { ok: true };
  },
  "show-lab": () => {
    const folder = path.join(home, "profile", "lab");
    fs.mkdirSync(folder, { recursive: true });
    shell.openPath(folder);
    return { ok: true };
  },
  "claude-login": ({ path: exe }) => claudeLogin(exe),
  "claude-code": ({ code }) => {
    login?.stdin.write(String(code).trim() + "\n");
    return { ok: Boolean(login) };
  },
  "claude-cancel": () => {
    // Windows: claude.cmd runs under a shell, and ending the shell alone leaves the sign-in
    // itself (claude.exe) waiting in the background. taskkill ends the two together.
    if (login && WIN) spawn("taskkill", ["/pid", String(login.pid), "/T", "/F"], { windowsHide: true });
    else login?.kill();
    return { ok: true };
  },
  privacy: ({ pane }) => {
    if (MAC && PRIVACY_PANES.includes(pane)) {
      shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?Privacy_${pane}`);
    }
    // Windows has one such switch that matters here: whether desktop apps may use the microphone
    if (WIN && pane === "Microphone") shell.openExternal("ms-settings:privacy-microphone");
    return { ok: true };
  },
  link: ({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { ok: true };
  },
  "copy-home": () => {
    clipboard.writeText(home);
    return { ok: true };
  },
  copy: ({ text }) => {
    clipboard.writeText(String(text));
    return { ok: true };
  },
  listening: async () => ({
    listening: Boolean((await backendState())?.listening), auto: Boolean(settings().auto) }),
  "open-settings": ({ pane } = {}) => {
    showSetup(pane);
    return { ok: true };
  },
  // Claude mode, changed in settings: takes effect at once (the server restarts with it).
  "claude-mode": async ({ auto, autoModel }) => {
    const now = settings();
    if (Boolean(auto) === Boolean(now.auto) && (autoModel || "") === (now.autoModel || "")) return { ok: true };
    saveSettings({ auto: Boolean(auto), autoModel: autoModel || "" });
    await restartProgram();
    return { ok: true };
  },
  // The switches were turned on in System Settings: only a new process gets what macOS now
  // allows, so the program behind the page starts afresh.
  "permissions-changed": async () => {
    await restartProgram();
    return { ok: true };
  },
  "show-home": () => {
    shell.openPath(home);
    return { ok: true };
  },
  // The end of the first-run guide.
  finish: async ({ auto, autoModel }) => {
    const firstTime = !settings().setupDone;
    saveSettings({ setupDone: true, auto: Boolean(auto), autoModel: autoModel || "" });
    await restartBackend();     // picks up new voice and auto settings; a no-op for an outside server
    await start();
    if (firstTime && !auto) openHelp();     // the next thing to do is connect a Claude
    return { ok: true };
  },
};

// Light, dark or follow the system, for every window: pages follow prefers-color-scheme, which
// nativeTheme sets; they are told the choice so their own controls show it.
// The same names as the toolbar's button (app.js APPEARANCE) and the settings' 一般 pane.
const APPEARANCES = [["system", "跟隨系統"], ["light", "淺色"], ["dark", "深色"]];

function setAppearance(mode) {
  if (!APPEARANCES.some(([known]) => known === mode)) return;
  nativeTheme.themeSource = mode;
  if (settings().appearance !== mode) saveSettings({ appearance: mode });
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send("appearance", mode);
  menuItem(`appearance-${mode}`, (item) => { item.checked = true; });
}

// A menu item by its id, to change what it shows (checked, enabled).
function menuItem(id, change) {
  const item = Menu.getApplicationMenu()?.getMenuItemById(id);
  if (item) change(item);
}

// ---- window and menu ---------------------------------------------------------------
// What is still being typed in the page (app.js: saveNow) is saved before the program behind it
// stops. Resolves to why it could not be ("" when it is saved, or no page answers within 5 s).
const pageUnsaved = () => Promise.race([
  Promise.resolve(win?.webContents.executeJavaScript("window.saveNow?.()")).then((why) => why || "", () => ""),
  new Promise((done) => setTimeout(() => done(""), 5000)),
]);

const QUIT_WATCH_MS = 3000;     // how often the quit alert checks whether the notes got saved meanwhile

// Before quitting: true when what was typed is saved, or the user chose to let it go. HIG (Alerts):
// the title says what happened, the text how to fix it, the button what pressing it does (as macOS's
// 刪除並結束); no default button, so the alert is read first. Words as macOS: 無法儲存文件「…」。
async function mayQuit() {
  const why = await pageUnsaved();
  if (!why) return true;
  win?.show();
  // The retries go on behind the alert: once the notes are in, it closes by itself and quitting goes on.
  const done = new AbortController();
  let saved = false;
  const watch = setInterval(async () => {
    if (!saved && !await pageUnsaved()) {
      saved = true;
      done.abort();
    }
  }, QUIT_WATCH_MS);
  const { response } = await dialog.showMessageBox(win, {
    // defaultId = cancelId: on macOS no button takes Return (Electron has no "no default"); Esc
    // cancels. noLink: plain buttons on Windows, not command links.
    type: "warning", message: "無法儲存講稿。", detail: why,
    buttons: ["捨棄並結束", "取消"], defaultId: 1, cancelId: 1, noLink: true, signal: done.signal });
  clearInterval(watch);
  return saved || response === 0;
}

// New settings take effect in a fresh program. What is typed is saved first; what cannot be saved
// yet goes along with the page (app.js: autosaver keep) and is saved once it can, so nothing to ask.
async function restartProgram() {
  if (!backend) return;
  await pageUnsaved();
  await restartBackend();
  await start();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, ...settings().bounds, minWidth: 900, minHeight: 600,
    title: TITLE, webPreferences: { preload: path.join(__dirname, "preload.js") } });
  win.on("close", (event) => {
    saveSettings({ bounds: win.getNormalBounds() });
    if (quitting) return;
    event.preventDefault();     // quit in order (before-quit): the page saves first, then the program stops
    app.quit();
  });
  win.on("closed", () => {
    win = null;
    app.quit();     // the 連接 Claude window alone does not keep the app open
  });

  const contents = win.webContents;
  // npm start: the page's errors show in the terminal, so a broken change is seen at once
  if (!app.isPackaged) {
    contents.on("console-message", ({ level, message, lineNumber, sourceId }) => {
      if (level === "error" || level === "warning") console.log(`[page ${level}] ${message} (${String(sourceId).split("/").pop()}:${lineNumber})`);
    });
  }
  contents.on("did-start-loading", () => {
    pageReady = false;
    menuItem("reload-deck", (item) => { item.enabled = false; });     // until the page says a deck is open
  });
  contents.on("did-finish-load", () => {
    pageReady = Boolean(backend) && contents.getURL().startsWith(PAGE);
    if (pageReady && pendingDeck) {
      const file = pendingDeck;
      pendingDeck = null;
      openDeck(file);
    }
  });
  contents.on("did-fail-load", (event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !url.startsWith(PAGE)) return;     // -3: replaced by a newer load
    showStatus({ title: `連不上${APP}`, message: `${url}（${description}）`,
                 actions: [["retry", "重新啟動"], ["quit", "結束"]] });
  });
  // The window only ever shows the annotator; links go to the browser.
  contents.on("will-navigate", (event, url) => {
    if (!url.startsWith(PAGE)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
}

// Every toolbar button is in the menu bar too (HIG: Toolbars › macOS): 開啟簡報 and 重新讀取 in 檔案,
// 外觀 in 顯示方式, 連接 Claude in 說明, 設定 in the app menu. What cannot be used now is disabled, not hidden.
function buildMenu() {
  const name = app.name;
  const settingsItem = { label: "設定…", accelerator: "CmdOrCtrl+,", click: () => home && showSetup() };
  const appearance = settings().appearance || "system";
  return Menu.buildFromTemplate([
    ...(!MAC ? [] : [{ label: name, submenu: [
      { label: `關於${name}`, role: "about" },
      { type: "separator" },
      settingsItem,
      { type: "separator" },
      { label: "服務", role: "services" },
      { type: "separator" },
      { label: `隱藏${name}`, role: "hide" },
      { label: "隱藏其他", role: "hideOthers" },
      { label: "顯示全部", role: "unhide" },
      { type: "separator" },
      { label: `結束${name}`, role: "quit" }] }]),
    { label: "檔案", submenu: [
      { label: "開啟簡報…", accelerator: "CmdOrCtrl+O", click: chooseDeck },
      { label: "最近開啟", role: "recentDocuments", submenu: [{ label: "清除選單", role: "clearRecentDocuments" }] },
      { type: "separator" },
      // enabled while a presentation is open (the page says so: deck-open)
      { id: "reload-deck", label: "重新讀取", enabled: false,
        click: () => win?.webContents.executeJavaScript("window.reloadDeck?.()").catch(console.error) },
      { type: "separator" },
      // the file manager goes by its own name on each system (as in the settings' Claude pane)
      { label: MAC ? "在 Finder 顯示程式資料夾" : "在檔案總管顯示程式資料夾", click: () => home && shell.openPath(home) },
      { type: "separator" },
      ...(MAC ? [{ label: "關閉視窗", role: "close" }] : [settingsItem, { type: "separator" }, { label: "結束", role: "quit" }])] },
    { label: "編輯", submenu: [
      { label: "還原", role: "undo" },
      { label: "重做", role: "redo" },
      { type: "separator" },
      { label: "剪下", role: "cut" },
      { label: "拷貝", role: "copy" },
      { label: "貼上", role: "paste" },
      { label: "全選", role: "selectAll" }] },
    { label: "顯示方式", submenu: [
      { label: "外觀", submenu: APPEARANCES.map(([mode, label]) => ({
        id: `appearance-${mode}`, label, type: "radio", checked: mode === appearance, click: () => setAppearance(mode) })) },
      { type: "separator" },
      { label: "重新載入", role: "reload" },
      { label: "開發者工具", role: "toggleDevTools" },
      { type: "separator" },
      { label: "實際大小", role: "resetZoom" },
      { label: "放大", role: "zoomIn" },
      { label: "縮小", role: "zoomOut" },
      { type: "separator" },
      { label: "切換全螢幕", role: "togglefullscreen" }] },
    { label: "視窗", role: "window", submenu: [
      { label: "縮到最小", role: "minimize" },
      { label: "縮放", role: "zoom" },
      { type: "separator" },
      { label: "全部移至最前", role: "front" }] },
    { label: "說明", role: "help", submenu: [
      { label: "拷貝給 Claude 的提示", accelerator: "CmdOrCtrl+Shift+K", click: copyPrompt },
      { label: "連接 Claude…", click: () => openHelp() },
      { type: "separator" },
      { label: "完整說明（GitHub）", click: () => shell.openExternal("https://github.com/divest0111/slide-annotator#readme") }] },
  ]);
}

// ---- app ------------------------------------------------------------------------
const fromPage = (event, page) => {
  const url = event.senderFrame?.url || "";
  return url.startsWith("file:") && url.split("?")[0].endsWith(page);
};

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (event, argv, folder) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const deck = WIN && deckArgument(argv, folder);     // a .pptx opened with the app while it runs
    if (deck) openDeck(deck);
  });
  // A .pptx dropped on the Dock icon, or opened with this app from Finder.
  app.on("open-file", (event, file) => {
    event.preventDefault();
    openDeck(file);
  });
  app.on("window-all-closed", () => app.quit());
  // Quit in order: what is typed is saved (or the user lets it go, or stays), then the program stops.
  let leaving = null;
  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    leaving ??= mayQuit().then(async (go) => {
      leaving = null;
      if (!go) return;
      quitting = true;
      task?.kill();
      login?.kill();
      win?.hide();
      if (backend) await stopBackend();
      app.quit();
    });
  });
  process.on("exit", () => backend?.child?.kill("SIGKILL"));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => app.quit());

  ipcMain.on("brand", (event) => { event.returnValue = { name: APP, title: TITLE }; });
  // System Settings › Accessibility › Display, for glass.css
  ipcMain.on("display-settings", (event) => {
    event.returnValue = { reduceTransparency: Boolean(nativeTheme.prefersReducedTransparency),
                          increaseContrast: Boolean(nativeTheme.shouldUseHighContrastColors) };
  });
  ipcMain.handle("status", () => status);
  ipcMain.on("act", (event, id) => {
    if (fromPage(event, "status.html") && Object.hasOwn(ACTIONS, id)) ACTIONS[id]();
  });
  ipcMain.handle("setup", async (event, action, params = {}) => {
    if (!fromPage(event, "setup.html") || !Object.hasOwn(SETUP, action)) {
      return { ok: false, error: "不支援的動作" };
    }
    try {
      return await SETUP[action](params);
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
  ipcMain.on("open-deck", (event, file) => openDeck(String(file)));
  ipcMain.on("open-help", () => openHelp());
  // The annotator page: a presentation is open (true) or it shows the start page (false).
  ipcMain.on("deck-open", (event, open) => {
    if (event.sender === win?.webContents) menuItem("reload-deck", (item) => { item.enabled = Boolean(open); });
  });
  // ⚙ on the annotator page, or a pane it points to (說話 before speech is set up: "voice")
  ipcMain.on("open-settings", (event, pane) => home && showSetup(["general", "powerpoint", "voice", "claude"].includes(pane) ? pane : ""));
  ipcMain.on("appearance-get", (event) => { event.returnValue = nativeTheme.themeSource; });
  // A question before something that cannot be undone easily: native, in the user's language,
  // the action's verb on the default button and 取消 beside it (HIG: Alerts: the user chose this
  // action, so Return confirms it). noLink: plain buttons on Windows, not command links.
  ipcMain.handle("confirm", async (event, { message, detail, ok }) => {
    const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
      type: "warning", message: String(message), detail: detail ? String(detail) : undefined,
      buttons: [String(ok), "取消"], defaultId: 0, cancelId: 1, noLink: true });
    return response === 0;
  });
  ipcMain.on("appearance-set", (event, mode) => setAppearance(mode));

  app.whenReady().then(() => {
    setAppearance(settings().appearance || "system");
    Menu.setApplicationMenu(buildMenu());
    serveScheme();
    createWindow();
    const deck = WIN && deckArgument(process.argv);     // the app was started by opening a .pptx
    if (deck) openDeck(deck);
    start();
  });
}
