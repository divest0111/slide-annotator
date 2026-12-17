"use strict";
// Settings (its own window, ⌘,) and the first-run guide (?mode=welcome, in the main window).
// Both are built from the same parts ("groups"): settings shows them in panes, the guide as steps.
// Everything the page does goes through window.desktop.setup (main.js), which runs app.doctor,
// app.setup_wizard and the like and passes their output back.
const $ = (id) => document.getElementById(id);
const APP = window.desktop.appName;       // from app/brand.json, through main.js
const query = new URLSearchParams(location.search);
const WELCOME = query.get("mode") === "welcome";

let state = null;           // from main.js: environment, app.doctor check, lab defaults, settings
let logBox = null;          // where the running command's output goes
const voice = { kind: null, local: "small", url: "", model: "qwen", key: "", punctuation: false };
const claude = { mode: null, model: "" };
let renderResult = null;    // the last 試轉一頁
let micResult = null;
let voiceResult = null;
let templateError = "";     // why the chosen lab template was refused

const LOCAL = {
  small: ["Whisper small", "約 1 GB，較不準"],
  turbo: ["Whisper large-v3-turbo", "約 1.6 GB"],
  breeze: ["Breeze ASR 25", "約 3.1 GB，台灣華語、中英混講"],
};
const ADDIN = {
  current: ["ok", "已安裝"],
  outdated: ["warn", "有新版"],
  missing: ["todo", "試轉時會自動安裝"],
  refused: ["warn", "PowerPoint 沒載入；轉圖時按「啟用巨集」"],
  unavailable: ["warn", "裝不了；轉圖時按「啟用巨集」"],
  blocked: ["warn", "要先允許上一項"],
};

// ---- small DOM helpers ------------------------------------------------------------------
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

// A row: a status mark (ok, warn, todo, wait; null for a plain setting), a title with one short
// line, and controls.
const MARKS = { ok: "✓", warn: "!", todo: "", wait: "" };
function row(kind, title, detail, ...actions) {
  return el("div", { class: "row" + (kind === "dim" ? " dim" : kind ? "" : " plain") },
    kind ? el("span", { class: "mark " + (kind === "dim" ? "todo" : kind) }, MARKS[kind] || "") : null,
    el("div", {}, el("b", {}, title), detail ? el("p", {}, detail) : null),
    el("div", { class: "actions" }, ...actions));
}
const group = (...children) => el("div", { class: "group lg" }, ...children);
const button = (label, onClick, primary = false) => Kit.button({ label, kind: primary && "primary", onClick });
const message = (kind, text) => el("p", { class: "msg " + kind }, text);
// The technical text behind a failure, folded away until asked for.
const details = (text) => text ? el("details", { class: "more" }, el("summary", {}, "詳細資訊"), el("pre", { class: "log scrolls" }, text)) : null;

// One choice of a few (kit.js): options [[value, label]].
const segmented = (options, value, onChoose) =>
  Kit.segmented({ options: options.map(([value, label]) => ({ value, label })), value, onChoose });

// Runs an action of main.js with the clicked button shown as busy and its output under `box`.
function act(target, action, params, box) {
  const run = async () => {
    if (box) {
      logBox = el("pre", { class: "log scrolls" });
      box.append(logBox);
    }
    try {
      return await window.desktop.setup(action, params);
    } finally {
      logBox = null;
    }
  };
  return target ? Kit.busy(target, run, "處理中…") : run();
}
window.desktop.onLog((line) => {
  if (!logBox) return;
  logBox.textContent += (logBox.textContent ? "\n" : "") + line;
  logBox.scrollTop = logBox.scrollHeight;
});

// ---- the parts -------------------------------------------------------------------------------
const envReady = () => state.env.venv && state.env.config;
const notReady = (title) => group(row("dim", title, "先安裝程式環境"));

function appearanceGroup() {
  const control = segmented([["system", "跟隨系統"], ["light", "淺色"], ["dark", "深色"]], window.appearance.get(),
                            (mode) => window.appearance.set(mode));
  control.id = "appearance";
  return group(row(null, "外觀", "", control));
}
// Changed somewhere else (the toolbar, the menu bar): the 一般 pane shows it at once.
window.appearance.onChange((mode) => {
  const control = document.getElementById("appearance");
  if (control) Kit.choose(control, mode);
});

function envGroup() {
  const box = group();
  if (envReady()) {
    box.append(row("ok", "Python 環境", "已安裝（App 自己用的）",
                   button("重新安裝", (e) => installEnv(e.target, box))));
  } else if (!state.env.basePython) {
    box.append(row("warn", "找不到 Python", "裝好 uv 或 Python 3.10–3.12 後重新檢查",
                   button("下載 uv", () => window.desktop.setup("link", { url: "https://docs.astral.sh/uv/getting-started/installation/" })),
                   button("重新檢查", load)));
  } else {
    box.append(row("todo", "Python 環境", "約 100 MB、一兩分鐘；不影響電腦上其他的 Python",
                   button("安裝", (e) => installEnv(e.target, box), true)));
  }
  return box;
}

async function installEnv(target, box) {
  const result = await act(target, "install-env", {}, box);
  if (!result?.ok) box.append(message("bad", `無法安裝。${result?.error || ""}`));
  await load();
}

function pptGroup() {
  const ppt = state.check?.powerpoint;
  if (!ppt) return notReady("PowerPoint");
  const mac = isMac();
  const box = group();
  if (!ppt.installed) {
    box.append(row("warn", "找不到 Microsoft PowerPoint", mac ? "裝到「應用程式」資料夾後重新檢查" : "安裝 PowerPoint 後重新檢查",
                   button("重新檢查", load)));
    return box;
  }
  box.append(row("ok", "Microsoft PowerPoint", `版本 ${ppt.version || "不明"}`));

  // Only macOS asks before an app may read another app's files, and needs the add-in to render
  // without a question each time. On Windows there is PowerPoint itself and the test, no more.
  if (mac) {
    if (ppt.appData === false) {
      box.append(row("warn", "取用其他 App 的資料", `在「檔案與檔案夾」›「${APP}」打開兩個開關，再按「重新檢查」`,
                     button("打開系統設定", () => window.desktop.setup("privacy", { pane: "FilesAndFolders" })),
                     button("重新檢查", recheck, true)));
    } else {
      box.append(row(ppt.appData ? "ok" : "todo", "取用其他 App 的資料", ppt.appData ? "已允許" : "試轉時會檢查"));
    }

    const [kind, text] = ADDIN[ppt.addin] || ["todo", ppt.addin];
    const addinButtons = [];
    if (ppt.addin === "current") {
      addinButtons.push(button("移除", async (e) => {
        if (!await window.desktop.confirm({ message: "移除轉圖增益集？", detail: "之後轉圖時會問「啟用巨集」。", ok: "移除" })) return;
        await act(e.target, "addin-remove");
        load();
      }));
    } else if (["missing", "outdated", "refused"].includes(ppt.addin)) {
      addinButtons.push(button(ppt.addin === "outdated" ? "更新" : ppt.addin === "refused" ? "再試一次" : "安裝",
                               async (e) => { await act(e.target, "addin-install"); load(); }));
    }
    box.append(row(kind, "轉圖增益集", text, ...addinButtons));
  }

  // The result is the row itself: what happened in one line, the fix as a button, details folded.
  const test = el("div");
  const detail = renderResult?.ok ? `成功，${renderResult.seconds} 秒` : renderResult ? renderResult.error || "沒有轉成功"
                 : mac ? "問能不能控制 PowerPoint 時，按「好」" : "請 PowerPoint 轉一頁範例，確認能用";
  const fix = renderResult && !renderResult.ok && /自動化|權限/.test(detail)
    ? button("打開系統設定", () => window.desktop.setup("privacy", { pane: "Automation" })) : null;
  box.append(row(renderResult?.ok ? "ok" : renderResult ? "warn" : "todo", "試轉一頁", detail, fix,
    button(renderResult?.ok ? "再試一次" : "試轉一頁", async (e) => { renderResult = await act(e.target, "render-test", {}, test); load(); },
           !renderResult?.ok)), test);
  if (renderResult?.ok) test.append(el("img", { class: "sample", src: renderResult.image, alt: "試轉的投影片" }));
  else if (renderResult?.detail) test.append(details(renderResult.detail));
  return box;
}

function currentVoice() {
  const v = state.check?.voice;
  if (!v) return null;
  return { kind: v.name === "remote" ? "remote" : v.name === "none" ? "none" : "local", local: v.name, ...v };
}

function describeVoice(v) {
  if (v.name === "none") return "不用語音";
  if (v.name === "remote") return `共用伺服器（${v.model === "breeze" ? "Breeze" : "Qwen"}）`;
  return `這台電腦（${LOCAL[v.name]?.[0] || v.name}）${v.punctuation ? "＋標點" : ""}`;
}

function voiceGroup() {
  const current = currentVoice();
  if (!current) return notReady("語音");
  const m = state.check.machine;
  const recommended = state.lab.url ? "remote" : m.recommend === "none" ? "none" : "local";
  if (voice.kind === null) {      // first render: start from what is set up now
    Object.assign(voice, {
      kind: current.kind, local: current.kind === "local" ? current.local : (m.recommend in LOCAL ? m.recommend : "small"),
      url: current.url || state.lab.url || "", model: current.model || state.lab.model || "qwen",
      punctuation: current.punctuation });
  }
  const box = group();
  const card = el("div", { class: "box" });
  const option = (kind, title, detail) => el("label", { class: "choice" + (voice.kind === kind ? " on" : "") },
    el("input", { type: "radio", name: "voice", onchange: () => { voice.kind = kind; voiceResult = null; render(); } }),
    el("b", {}, title, kind === recommended ? el("span", { class: "tag" }, "建議") : null),
    el("span", {}, detail));
  card.append(el("div", { class: "choices" },
    option("remote", "共用語音伺服器", "團隊的伺服器，不用下載"),
    option("local", "這台電腦跑模型", "下載 1–3 GB"),
    option("none", "不用語音", "打字，或用系統聽寫")));

  if (voice.kind === "remote") {
    const keyHint = current.hasKey ? "金鑰已設定（留空沿用）" : "金鑰（向管理者拿）";
    card.append(el("div", { class: "fields" },
      el("input", { class: "field", type: "text", value: voice.url, placeholder: "https://伺服器/asr", "aria-label": "語音伺服器網址",
                    oninput: (e) => { voice.url = e.target.value.trim(); } }),
      el("input", { class: "field", type: "password", value: voice.key, placeholder: keyHint, "aria-label": "金鑰",
                    oninput: (e) => { voice.key = e.target.value.trim(); } })));
    const result = el("span", { class: "grow" });
    if (voiceResult) result.append(message(voiceResult.ok ? "ok" : "bad", voiceResult.ok ? "連線正常" : voiceResult.error));
    card.append(el("div", { class: "line" },
      segmented([["qwen", "Qwen（有標點）"], ["breeze", "Breeze（台灣華語）"]], voice.model, (id) => { voice.model = id; render(); }),
      result,
      button("測試連線", async (e) => {
        voiceResult = voice.url ? await act(e.target, "voice-test", { url: voice.url, model: voice.model, key: voice.key })
                                : { ok: false, error: "請先填伺服器網址" };
        render();
      })));
  } else if (voice.kind === "local") {
    card.append(el("div", { class: "line" }, el("span", { class: "muted small" }, "模型"),
      el("select", { onchange: (e) => { voice.local = e.target.value; } },
        ...Object.entries(LOCAL).map(([id, [name, size]]) => el("option", { value: id, selected: voice.local === id }, `${name}（${size}）`)))));
    if (m.memoryGB && m.memoryGB < 16) card.append(message("note", `只有 ${m.memoryGB} GB 記憶體，會很慢；建議用共用伺服器`));
  }
  if (voice.kind === "local" || (voice.kind === "remote" && voice.model === "breeze")) {
    card.append(el("label", { class: "line small" },
      el("input", { type: "checkbox", checked: voice.punctuation, onchange: (e) => { voice.punctuation = e.target.checked; } }),
      "加標點（約 62 MB）"));
  }
  const chosen = voice.kind === "local" ? voice.local : voice.kind;
  const same = chosen === current.name && (voice.kind !== "remote" || (voice.url === current.url && voice.model === current.model && !voice.key));
  card.append(el("div", { class: "line" },
    el("span", { class: "msg note grow" }, `目前：${describeVoice(current)}${same ? "" : "（還沒套用）"}`),
    button("套用", (e) => applyVoice(e.target, card), !same)));
  box.append(card);

  if (current.name !== "none" && current.recorder) {
    let level = null;
    if (micResult) {             // set through the DOM: the page's security policy refuses style attributes
      const bar = el("i");
      bar.style.width = `${Math.min(100, Math.round(micResult.peak * 100))}%`;
      level = el("span", { class: "meter" }, bar);
    }
    box.append(row(micResult?.ok ? "ok" : micResult ? "warn" : "todo", "麥克風",
      micResult?.ok ? `收得到聲音（${micResult.device}）` : micResult ? (micResult.error || "沒收到聲音：檢查麥克風權限")
        : isMac() ? "問能不能用麥克風時，按「好」" : "試錄一段，確認收得到聲音",
      level, micResult && !micResult.ok ? button("打開系統設定", () => window.desktop.setup("privacy", { pane: "Microphone" })) : null,
      button("試錄 3 秒", async (e) => { micResult = await act(e.target, "mic-test"); render(); })));
  }
  return box;
}

async function applyVoice(target, card) {
  const params = { voice: voice.kind === "local" ? voice.local : voice.kind, url: voice.url, model: voice.model,
                   key: voice.key, punctuation: voice.kind !== "none" && voice.punctuation && !(voice.kind === "remote" && voice.model === "qwen") };
  // a missing field is said next to the fields, not in a box (HIG: Alerts are for what matters)
  const missing = voice.kind === "remote" && (!voice.url ? "請先填伺服器網址" :
                  !voice.key && !currentVoice().hasKey ? "請填金鑰（向伺服器的管理者拿）" : "");
  if (missing) {
    voiceResult = { ok: false, error: missing };
    render();
    return;
  }
  if (voice.kind === "local" && !await window.desktop.confirm({ message: `下載 ${LOCAL[voice.local][0]}？`,
      detail: `${LOCAL[voice.local][1]}，需要一段時間。`, ok: "下載" })) return;
  const result = await act(target, "voice-apply", params, card);
  if (!result?.ok) {
    card.append(message("bad", `無法套用。${result?.error || ""}`));
    return;
  }
  voice.key = "";
  voiceResult = null;
  micResult = null;
  await load();
}

// In settings a change takes effect at once; in the first-run guide, at 開始使用.
async function saveClaude() {
  if (!WELCOME) await window.desktop.setup("claude-mode", { auto: claude.mode === "auto", autoModel: claude.model });
}

function claudeGroup() {
  const c = state.check?.claude;
  if (claude.mode === null) Object.assign(claude, { mode: state.settings.auto ? "auto" : "chat", model: state.settings.autoModel });
  const box = group();
  const option = (mode, title, detail) => el("label", { class: "choice" + (claude.mode === mode ? " on" : "") },
    el("input", { type: "radio", name: "claude", onchange: async () => { claude.mode = mode; render(); await saveClaude(); } }),
    el("b", {}, title), el("span", {}, detail));
  box.append(el("div", { class: "box" }, el("div", { class: "choices" },
    option("chat", "搭配聊天室", "在簡報的資料夾開 Claude，貼上提示"),
    option("auto", "自動模式", "按「送出」就在背景修改"))));

  if (claude.mode === "chat") return box;
  if (!c) {
    box.append(row("dim", "Claude Code", "先安裝程式環境"));
    return box;
  }
  if (!c.path) {
    box.append(row("warn", "找不到命令列的 claude", "安裝後重新檢查",
                   button("安裝說明", () => window.desktop.setup("link", { url: "https://docs.claude.com/en/docs/claude-code/setup" })),
                   button("重新檢查", load)));
    return box;
  }
  box.append(row("ok", "Claude Code", c.path));
  const loginBox = el("div");
  if (c.loggedIn) {
    box.append(row("ok", "已登入", c.plan ? `方案：${c.plan}` : ""));
  } else {
    box.append(row("warn", "還沒登入", "用有訂閱的帳號（和桌面 App 分開登入）",
      button("登入", (e) => claudeLogin(e.target, loginBox, c.path), true)), loginBox);
  }
  box.append(row(null, "模型", "用你的訂閱額度，不另外收費",
    el("select", { onchange: async (e) => { claude.model = e.target.value; await saveClaude(); } },
      ...[["", "預設"], ["sonnet", "Sonnet（較省額度）"], ["opus", "Opus"]].map(([id, label]) =>
        el("option", { value: id, selected: claude.model === id }, label)))));
  return box;
}

async function claudeLogin(target, box, path) {
  box.replaceChildren();
  const code = el("input", { class: "field grow", type: "text", placeholder: "登入頁給的代碼（有的話）" });
  const line = el("div", { class: "box" }, el("div", { class: "line" }, code,
    button("送出代碼", async () => {
      await window.desktop.setup("claude-code", { code: code.value });
      code.value = "";
    }),
    button("取消", () => window.desktop.setup("claude-cancel"))));
  const pending = act(target, "claude-login", { path }, box);
  box.append(line);
  const result = await pending;
  line.remove();
  if (!result?.ok) box.append(message("bad", "沒有登入成功，可以再按一次「登入」。"));
  await load();
}

function versionsGroup() {
  const check = state.check;
  if (!check) return notReady("舊版本與公版");
  const count = el("input", { class: "field", type: "number", min: "1", max: "200", step: "1", value: String(check.keepVersions),
                              "aria-label": "最近幾輪全部保留" });
  const saved = el("span", { class: "msg note" });
  count.onchange = async () => {
    const result = await window.desktop.setup("keep-versions", { count: count.value });
    saved.className = "msg " + (result.ok ? "ok" : "bad");
    saved.textContent = result.ok ? "已儲存" : result.error;
  };
  const lab = check.lab || {};
  return group(
    row(null, "最近幾輪全部保留", "每次送出存一版；更早的每天留一份、留 30 天", saved, count),
    row(templateError ? "warn" : null, "公版範本", templateError || (lab.template ? "已設定" : "選填：團隊共用的範本"),
      button(lab.template ? "換一個" : "選擇檔案…", async (e) => {
        const result = await act(e.target, "lab-template");
        if (result && !result.ok && !result.cancelled) templateError = result.error;
        load();
      })),
    row(null, "公版規則", lab.rules ? "已設定" : "選填：放成 profile/lab/rules.md",
      button("打開資料夾", () => window.desktop.setup("show-lab"))));
}

// ---- connecting Claude (chat mode): the prompt, the steps, how it works -----------------------
// Everything about connecting lives here, in the Claude pane: no window of its own (HIG: help sits
// next to the task it is about).
const connect = { prompt: "", deck: "", listening: false, auto: false, how: "desktop", copied: query.get("copied") === "1" };

function promptGroup() {
  const live = el("span", { class: "live" + (connect.listening ? " on" : "") }, el("i"),
                  connect.listening ? "Claude 在線" : connect.auto ? "自動模式" : "Claude 未連線");
  const copy = button(connect.copied ? "已拷貝" : "拷貝提示", async (e) => {
    await window.desktop.setup("copy", { text: connect.prompt });
    connect.copied = true;
    e.target.textContent = "已拷貝";
    setTimeout(() => { connect.copied = false; e.target.textContent = "拷貝提示"; }, 2000);
  }, true);
  return group(el("div", { class: "box" },
    el("pre", { class: "prompt-text" }, connect.prompt || "產生中…"),
    el("div", { class: "line" }, live,
       el("span", { class: "muted small grow" }, connect.deck ? `每份簡報都貼這同一段 · 現在開著 ${connect.deck}` : "每份簡報都貼這同一段"),
       copy)));
}

const STEPS_BY_WAY = {
  desktop: ["打開 Claude 桌面 App，切到「Code」", "開新工作階段，資料夾選簡報所在的資料夾", "貼上提示，送出",
            "Claude 問能不能執行指令時，按「允許」", "看到「Claude 在線」，就能圈選、送出"],
  cli: ["在終端機到簡報所在的資料夾，執行 claude", "貼上提示，按 Enter", "Claude 問能不能執行指令時，選允許",
        "看到「Claude 在線」，就能圈選、送出"],
};
function stepsGroup() {
  const steps = el("ol", { class: "steps" }, ...STEPS_BY_WAY[connect.how].map((text) => el("li", {}, el("div", {}, text))));
  const box = group(el("div", { class: "box" },
    segmented([["desktop", "桌面 App"], ["cli", "終端機"]], connect.how, (way) => { connect.how = way; render(); }), steps));
  if (connect.how === "cli") {
    box.append(row(null, "還沒有 claude 指令？", "",
      button("安裝說明", () => window.desktop.setup("link", { url: "https://docs.claude.com/en/docs/claude-code/setup" }))));
  }
  return box;
}

function howGroup() {
  const mac = state.platform === "darwin";
  return group(
    el("div", { class: "box" }, el("ul", { class: "points" },
      el("li", {}, `${APP}和 Claude 透過同一個資料夾裡的檔案交換意見，不用金鑰`),
      el("li", {}, "原始簡報不會動；修改的是「檔名_latest.pptx」"),
      el("li", {}, "每次送出前的版本存在 old_versions/"),
      el("li", {}, "這份簡報的紀錄存在 .slide-annotator/"),
      el("li", {}, "個人風格只在你同意時才會改")),
      el("div", { class: "tree" },
        ...[["你的資料夾/", ""], ["├─ 簡報.pptx", "原始檔"], ["├─ 簡報_latest.pptx", "修改後"],
            ["├─ old_versions/", "舊版本"], ["└─ .slide-annotator/", "紀錄"]].flatMap(([code, note]) => [el("code", {}, code), el("em", {}, note)]))),
    row(null, "程式資料夾", state.home,
      button("拷貝路徑", async (e) => {
        await window.desktop.setup("copy", { text: state.home });
        e.target.textContent = "已拷貝";
        setTimeout(() => { e.target.textContent = "拷貝路徑"; }, 1500);
      }),
      button(mac ? "在 Finder 顯示" : "在檔案總管顯示", () => window.desktop.setup("show-home"))));
}

// The prompt and whether a Claude is listening, kept fresh while the Claude pane is open.
async function refreshConnect() {
  try {
    const [{ text, deck }, { listening, auto }] = await Promise.all([window.desktop.setup("prompt"), window.desktop.setup("listening")]);
    const changed = text !== connect.prompt || listening !== connect.listening || auto !== connect.auto ||
                    (deck || "").split(/[\\/]/).pop() !== connect.deck;
    Object.assign(connect, { prompt: text, deck: (deck || "").split(/[\\/]/).pop(), listening, auto });
    if (changed && state && !WELCOME && pane === "claude") render();
  } finally {
    setTimeout(refreshConnect, 2000);
  }
}

// ---- settings: panes ---------------------------------------------------------------------
// A pane: its name (also the window title), icon, parts [heading, group], and whether it needs
// attention (a dot on its button).
const PANES = [
  { id: "general", name: "一般", icon: "gear", parts: () => [["", appearanceGroup], ["程式環境", envGroup], ["舊版本與公版", versionsGroup]],
    attention: () => !envReady() },
  { id: "powerpoint", name: "PowerPoint", icon: "slide", parts: () => [["", pptGroup]],
    attention: () => { const p = state.check?.powerpoint; return Boolean(p && (!p.installed || p.appData === false)); } },
  { id: "voice", name: "語音", icon: "mic", parts: () => [["", voiceGroup]], attention: () => false },
  { id: "claude", name: "Claude", icon: "sparkle",
    parts: () => claude.mode === "auto" || state.settings.auto && claude.mode === null
      ? [["", claudeGroup], ["運作原理", howGroup]]
      : [["", claudeGroup], ["給 Claude 的提示", promptGroup], ["怎麼開始", stepsGroup], ["運作原理", howGroup]],
    attention: () => claude.mode === "auto" && Boolean(state.check) && !(state.check.claude.path && state.check.claude.loggedIn) },
];
// Before the check comes back (a few seconds), the platform comes from the browser.
const isMac = () => (state ? state.platform === "darwin" : /Mac/.test(navigator.platform));
const panes = () => PANES.filter((p) => !p.mac || isMac());
let pane = query.get("pane") || localStorage.getItem("settingsPane") || "general";

function renderPanes() {
  const list = panes();
  if (!list.some((p) => p.id === pane)) pane = list[0].id;
  const current = list.find((p) => p.id === pane);
  document.title = current.name;              // the window's title names the pane (HIG: Settings)
  $("panes").hidden = false;
  // The panes are a tab bar on glass (kit.js), as in a macOS 26 settings toolbar. It is made
  // once, so its light can glide from pane to pane.
  const ids = list.map((p) => p.id).join();
  let bar = $("panes").firstElementChild;
  if (bar?.dataset.ids !== ids) {
    bar = Kit.segmented({ tabs: true, glass: true, iconSize: 20, options: list.map((p) => ({ value: p.id, label: p.name, icon: p.icon })),
      onChoose: (id) => { pane = id; localStorage.setItem("settingsPane", pane); render(); } });
    bar.dataset.ids = ids;
    $("panes").replaceChildren(bar);
  }
  Kit.choose(bar, pane);
  for (const p of list) Kit.flag(bar, p.id, state && p.attention() && "需要處理");
  // the window shows at once; its contents follow when the check is back
  $("pane").replaceChildren(...(state ? current.parts().flatMap(([heading, part]) => [heading ? el("h2", {}, heading) : null, part()]).filter(Boolean)
                                       : [el("p", { class: "msg note loading" }, "檢查中…")]));
}

// ---- first run: a welcome, then one step at a time ------------------------------------------
const STEPS = [
  { name: "安裝程式環境", line: "App 自己用的 Python，不影響電腦上其他的。", part: envGroup,
    blocked: () => !envReady() && "請先安裝程式環境。" },
  { name: "允許使用 PowerPoint", line: "用 PowerPoint 把投影片轉成圖片。", part: pptGroup, mac: true },
  { name: "語音輸入", line: "選填，之後在設定裡也能改。", part: voiceGroup },
  { name: "連接 Claude", line: "選一種方式，之後在設定裡也能改。", part: claudeGroup,
    blocked: () => claude.mode === "auto" && !(state.check?.claude.path && state.check?.claude.loggedIn) &&
                   "自動模式要先登入，或改選「搭配聊天室」。" },
];
const steps = () => STEPS.filter((s) => !s.mac || isMac());
let step = -1;        // -1: the welcome, before the first step

// What the app is and what is about to be set up (the steps themselves), with one button to begin.
function welcome() {
  return el("section", { class: "hero" },
    el("span", { class: "app-mark large" }, window.Icons.make("slide", 34)),
    el("h1", {}, `歡迎使用${APP}`),
    el("p", { class: "muted" }, "在投影片上圈選、給意見，Claude 幫你改。"),
    group(el("div", { class: "box" }, el("ol", { class: "steps" },
      ...steps().map((s) => el("li", {}, el("div", {}, s.name, el("small", {}, s.line))))))),
    button("開始設定", () => { step = 0; render(); }, true));
}

function renderStep() {
  const list = steps();
  const current = list[step];
  document.title = window.desktop.appTitle;
  $("welcome").hidden = $("stepsBar").hidden = $("footer").hidden = !current;
  if (!current) return $("pane").replaceChildren(welcome());
  $("welcomeTitle").textContent = current.name;
  $("welcomeLine").textContent = current.line;
  $("stepsBar").replaceChildren(...list.map((s, i) => el("span", { class: i <= step ? "done" : "" })));
  // the check takes a few seconds: until it is back, the step says so
  $("pane").replaceChildren(state ? current.part() : el("p", { class: "msg note loading" }, "檢查中…"));
  $("back").hidden = step === 0;
  $("next").textContent = step === list.length - 1 ? "開始使用" : "下一步";
  if (state && !current.blocked?.()) $("footMsg").textContent = "";     // what held 下一步 back is done
}

$("back").onclick = () => { step = Math.max(0, step - 1); $("footMsg").textContent = ""; render(); };
$("next").onclick = async (e) => {
  if (!state) return;
  const list = steps();
  const blocked = list[step].blocked?.();
  $("footMsg").textContent = blocked || "";
  if (blocked) return;
  if (step < list.length - 1) {
    step += 1;
    render();
    return;
  }
  await act(e.target, "finish", { auto: claude.mode === "auto", autoModel: claude.model });
};

// ---- page --------------------------------------------------------------------------------
function render() {
  const y = window.scrollY;
  if (WELCOME) renderStep();
  else renderPanes();
  window.scrollTo(0, y);
}

async function load() {
  state = await window.desktop.setup("state");
  render();
}
// After the switches were turned on in System Settings: look again, and when macOS now lets the
// app in, have the program behind the main window start afresh so it gets in as well.
async function recheck() {
  await load();
  if (state.check?.powerpoint.appData !== false) window.desktop.setup("permissions-changed");
}

render();
load();
refreshConnect();
