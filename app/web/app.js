"use strict";

const $ = (id) => document.getElementById(id);
const TAGS = ["不通順", "太長，精簡", "看不懂，講白話一點", "排版怪", "換一張圖", "講稿改口語"];
const GLOBAL_TAGS = ["知識點之間用 flow chart 串起來", "前後頁要接得上", "統一用詞", "每段結尾加小結", "整份精簡", "講稿更口語"];
let mode = "detail";      // "detail": one place on a slide; "global": a goal for many slides

let server = {};          // last /api/state
let current = 1;          // slide number
let slide = null;         // {shapes, notes, hasPrev}
let selection = null;     // what the next comment is about
let items = [];           // comments not yet sent
let editingIndex = null;  // index in items being edited in the list
let showChanges = false;  // mark what Claude changed in the last edit
let focusChange = null;   // index of the change the user clicked, highlighted once
let showingPrevious = false;
let seenVersion = null;
let editingNotes = false;

const storeKey = () => "annotations:" + server.deck;
const save = () => localStorage.setItem(storeKey(), JSON.stringify(items));
const changesNow = () => server.changes || [];

const svg = window.Icons.make;      // icons.js
// The add-comment shortcut as this system writes it (both work everywhere).
const ADD_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘↩" : "Ctrl + Enter";
document.getElementById("add").title = ADD_KEY;


// ---- toolbar: appearance; in the desktop app help and settings, in a browser tab a way to stop --
// Appearance cycles 跟隨系統 → 淺色 → 深色 (glass.js keeps it, for every window of the desktop app).
const APPEARANCE = { system: ["app", "跟隨系統"], light: ["sun", "淺色"], dark: ["moon", "深色"] };
function drawTheme(mode) {
  const [icon, label] = APPEARANCE[mode];
  const button = document.getElementById("theme");
  button.replaceChildren(svg(icon, 17));
  button.title = `外觀：${label}（按一下切換）`;
  button.setAttribute("aria-label", `外觀：${label}`);
}
document.getElementById("theme").onclick = () => {
  const modes = window.appearance.modes;
  window.appearance.set(modes[(modes.indexOf(window.appearance.get()) + 1) % modes.length]);
};
window.appearance.onChange(drawTheme);
drawTheme(window.appearance.get());
// help (connect Claude) and settings live in the app's settings window; closing the window quits
document.getElementById("help").onclick = () => window.desktop.openHelp();
document.getElementById("settings").onclick = () => window.desktop.openSettings();

// ---- draggable dividers --------------------------------------------------------
// Drag a line to give the slide, its notes or the comment panel more room. Each divider sets one
// length on <main> and remembers it (localStorage.layout); a double-click goes back to the usual.
(function initResizers() {
  const main = document.querySelector("main");
  const saved = JSON.parse(localStorage.getItem("layout") || "{}");
  const apply = (name, px) => main.style.setProperty(name, px ? `${Math.round(px)}px` : "");
  const box = (node) => node.getBoundingClientRect();
  const thumbs = () => box(document.getElementById("thumbs")).width;
  const side = () => box(document.querySelector("aside")).width;
  const stage = () => box(document.getElementById("stage"));
  const room = () => box(main).width - 32 - 28 - 380;      // padding + handles + the smallest slide
  // the slide as wide as it gets here with nothing dragged: its column, or what the window's height allows
  const widest = () => {
    const dragged = main.style.getPropertyValue("--slide-w");
    main.style.removeProperty("--slide-w");
    const width = stage().width;
    if (dragged) main.style.setProperty("--slide-w", dragged);
    return width;
  };
  // key: its name in localStorage.layout. size: what it is now. gain: how far it grows for each
  // pixel the pointer moves right (x) or down (y). range: the smallest and the largest it may be.
  // fills: at its largest the length is dropped again, so it follows the window.
  const dividers = {
    resizeLeft: { key: "thumbs", name: "--thumbs-w", axis: "x", size: thumbs, gain: () => 1,
                  range: () => [70, Math.min(280, room() - side())] },
    resizeRight: { key: "side", name: "--side-w", axis: "x", size: side, gain: () => -1,
                   range: () => [260, Math.min(760, room() - thumbs())] },
    // the line under the slide: up for more of the notes. The slide keeps its shape, so its
    // width follows its height.
    resizeNotes: { key: "slide", name: "--slide-w", axis: "y", size: () => stage().width,
                   gain: () => stage().width / stage().height, fills: true,
                   range: () => [240, widest()] },
  };
  const remember = (key, px) => {
    const layout = JSON.parse(localStorage.getItem("layout") || "{}");
    if (px) layout[key] = px; else delete layout[key];
    localStorage.setItem("layout", JSON.stringify(layout));
  };

  for (const [id, { key, name, axis, size, gain, range, fills }] of Object.entries(dividers)) {
    const handle = document.getElementById(id);
    const at = (event) => (axis === "x" ? event.clientX : event.clientY);
    let start = null;
    apply(name, saved[key]);
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      handle.setPointerCapture(event.pointerId);
      start = { at: at(event), size: size(), gain: gain(), range: range() };
      handle.classList.add("dragging");
      document.body.classList.add("resizing", axis);
    });
    handle.addEventListener("pointermove", (event) => {
      if (!start) return;
      const [least, most] = start.range;
      const px = Math.min(Math.max(start.size + (at(event) - start.at) * start.gain, least), most);
      apply(name, fills && px >= most ? null : px);
    });
    const end = () => {
      if (!start) return;
      start = null;
      handle.classList.remove("dragging");
      document.body.classList.remove("resizing", axis);
      remember(key, parseFloat(main.style.getPropertyValue(name)));
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    handle.addEventListener("dblclick", () => {
      apply(name, null);
      remember(key, null);
    });
  }
})();

// A button with an icon and a label, keeping the icon when the label changes.
function setLabel(button, iconName, text) {
  button.replaceChildren(svg(iconName), document.createTextNode(text));
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function post(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "X-Annotator": "1" },
    body: body instanceof Blob ? body : JSON.stringify(body || {}),
  });
  const data = await response.json();
  // settings: the settings pane where this is put right, when the program knows (fail offers it)
  if (!response.ok) throw Object.assign(new Error(data.error || response.statusText), { settings: data.settings });
  return data;
}

let toastTimer = null;
// A short message at the bottom. `action` = [label, callback] adds a button such as 復原.
function toast(text, error = false, ms = 2600, action = null) {
  const box = $("toast");
  $("toastText").textContent = text;
  const button = $("toastAction");
  button.hidden = !action;
  if (action) {
    button.textContent = action[0];
    button.onclick = () => {
      box.classList.remove("show");
      action[1]();
    };
  }
  box.classList.toggle("error", error);
  box.classList.toggle("actionable", Boolean(action));
  box.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove("show"), ms);
}
// Something did not work: say so. When it is put right in the settings, a button goes there.
function fail(error) {
  const fix = error.settings && window.desktop?.openSettings;
  toast(error.message, true, fix ? 10000 : 5000, fix ? ["打開設定", () => window.desktop.openSettings(error.settings)] : null);
}

// ---- server state -----------------------------------------------------
async function poll() {
  try {
    const next = await (await fetch("/api/state")).json();
    const deckChanged = next.deck !== server.deck;
    server = next;
    updateHeader();
    showStart(!server.deck);
    if (!server.deck) return;
    if (deckChanged) {
      items = JSON.parse(localStorage.getItem(storeKey()) || "[]");
      editingIndex = null;
      current = 1;
      seenVersion = null;
      notesSaver.flush();      // notes a restart left unsaved go out now that the deck is known
    }
    // Claude saved an outline for this deck: refresh the part picker.
    if (mode === "global" && structure && structureVersion !== structureKey()) loadStructure();
    if (server.version !== seenVersion && !notesSaver.sending) {
      const isUpdate = seenVersion !== null;
      seenVersion = server.version;
      const changes = changesNow();
      showChanges = changes.length > 0;
      focusChange = null;
      if (isUpdate && server.changed.length) current = server.changed[0];
      if (isUpdate && changes.length) current = changes.find((c) => c.slide > 0)?.slide || current;
      if (isUpdate && server.reply && !changes.length) toast(server.reply, false, 5000);
      if (isUpdate && changes.length) toast(`改好了：${changes.length} 處修改，已用綠框標出`, false, 3500);
      buildThumbs();
      await showSlide(current);
      renderList();
    }
  } catch (error) {
    setStatus("warn", "和程式的連線中斷");
  } finally {
    setTimeout(poll, 1500);
  }
}

const STATUS_TIPS = {
  "": "Claude 現在沒有在等意見。可以照常加意見，送出後到聊天室打「改」。",
  live: "送出後 Claude 會馬上開始改。",
  busy: "Claude 正在改，改好會自動標出改了哪裡。",
};
function setStatus(kind, text) {
  $("status").className = "pill " + kind;
  $("status").title = STATUS_TIPS[kind] || "";
  $("statusText").textContent = text;
}

function updateHeader() {
  // The presentation's own name; the working file's full name is on hover. Click it to rename.
  if (!$("deckName").hidden) {
    $("deckName").textContent = server.name || "";
    $("deckName").title = server.deck ? `${server.deck}（按一下改名）` : "";
    $("deckName").disabled = !server.name;
  }
  // The window carries the app's name too, after the presentation's (the user's choice; DESIGN.md §12).
  document.title = server.name ? `${server.name} — ${server.appTitle}` : server.appTitle;      // the name: app/brand.json
  // The file changed outside the annotator: say so, and light up the one button that fixes it.
  if (server.stale) setStatus("warn", "簡報在別處改過");
  else if (server.pending) setStatus("wait", server.listening ? "送出中…" : "已送出，到聊天室打「改」");
  else if (server.inProgress) setStatus("busy", "Claude 修改中");
  else if (server.listening) setStatus("live", "Claude 在線");
  else setStatus("", "Claude 未連線");
  $("reload").classList.toggle("attention", Boolean(server.stale));

  // 說話 is always there, so people know speech exists. When it cannot record yet it looks quiet,
  // says why on hover, and a click leads to where it is fixed (not disabled: a disabled button
  // shows no tooltip and does nothing). A recording in progress can always be stopped.
  const voice = server.features ? server.features.voice : "off";
  const unavailable = voice !== "ready" && recordingSlide === null;
  $("mic").hidden = false;
  // Still a working button (it opens settings), so not aria-disabled: assistive tools say the reason.
  $("mic").classList.toggle("unavailable", unavailable);
  $("mic").title = unavailable ? MIC_UNAVAILABLE[voice] || MIC_UNAVAILABLE.off : "說話（Ctrl + M）";
  $("mic").setAttribute("aria-description", unavailable ? $("mic").title : "");
  if (recordingSlide === null && voice === "ready" && $("micMsg").textContent.startsWith("語音")) $("micMsg").textContent = "";
  const dictation = server.platform === "darwin" ? "按兩下 Fn（🌐）鍵開啟聽寫" : "按 Win + H";
  $("comment").title = voice === "off" ? `要用講的可以${dictation}`
    : voice === "offline" ? `連不上語音伺服器，連上後「說話」按鈕會自己出現。現在要用講的可以${dictation}` : "";
}
// Rename, as on a Mac: click the document's title, type, Return to keep, Esc to leave it.
$("deckName").onclick = () => {
  const label = $("deckName");
  const field = el("input", "titleField");
  field.value = server.name;
  field.setAttribute("aria-label", "簡報名稱");
  field.spellcheck = false;
  label.hidden = true;
  label.after(field);
  field.focus();
  field.select();
  let settled = false;
  const settle = async (keep) => {
    if (settled) return;
    settled = true;
    const name = field.value.trim();
    field.remove();
    label.hidden = false;
    if (!keep || !name || name === server.name) return;
    label.textContent = name;
    try {
      await notesSaver.saveAll();      // the notes in line carry the old file name
      const before = storeKey();
      const result = await post("/api/rename", { name });
      // The same presentation under a new name: its unsent comments move along, and the page keeps its place.
      server = { ...server, deck: result.deck, name: result.name };
      const stored = localStorage.getItem(before);
      if (stored !== null) {
        localStorage.setItem(storeKey(), stored);
        localStorage.removeItem(before);
      }
      toast(`已改名為「${result.name}」`);
    } catch (error) {
      label.textContent = server.name;
      fail(error);
    }
  };
  field.onkeydown = (event) => {
    if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); settle(true); }
    else if (event.key === "Escape") { event.preventDefault(); settle(false); }
  };
  field.onblur = () => settle(true);
};

$("status").onclick = () => {
  if (server.stale) $("reload").click();
  else window.desktop?.openHelp?.();     // in the desktop app: how to connect Claude
};

// ---- slides -------------------------------------------------------------
// A slide image that fails to load (the server busy, PowerPoint still writing it) is asked for
// again a few times instead of staying a broken image.
function loadImage(img, url, tries = 3) {
  img.onerror = () => {
    if (tries-- <= 0) return;
    setTimeout(() => { img.src = `${url}&retry=${Date.now()}`; }, 600);
  };
  img.src = url;
}
function buildThumbs() {
  const box = $("thumbs");
  box.replaceChildren();
  for (let n = 1; n <= server.count; n++) {
    const button = el("button", "thumb" + (n === current ? " current" : ""));
    button.dataset.n = n;
    const img = el("img");
    img.loading = "lazy";
    img.style.aspectRatio = `${server.width} / ${server.height}`;   // keeps its size before it loads
    loadImage(img, `/img/${n}?v=${server.version}`);
    img.alt = `第 ${n} 頁`;
    button.append(img, el("span", "", String(n)));
    button.onclick = () => showSlide(n);
    box.append(button);
  }
  updateBadges();
}

// Dock-style magnification: the thumbnail under the pointer is largest and the
// ones around it get smaller with distance. It follows the pointer while scrolling.
let pointerY = null;
let magnifyFrame = 0;
const MAG_MAX = 0.42;        // extra scale right under the pointer
const MAG_RANGE = 170;       // px over which it fades to normal size

function magnify() {
  magnifyFrame = 0;
  const box = $("thumbs");
  box.classList.toggle("magnifying", pointerY !== null);
  for (const thumb of box.children) {
    if (pointerY === null) {
      thumb.style.removeProperty("--s");
      thumb.style.zIndex = "";
      continue;
    }
    const r = thumb.getBoundingClientRect();
    const d = Math.abs(r.top + r.height / 2 - pointerY);
    const s = d < MAG_RANGE ? 1 + MAG_MAX * (0.5 + 0.5 * Math.cos(Math.PI * d / MAG_RANGE)) : 1;
    thumb.style.setProperty("--s", s.toFixed(3));
    thumb.style.zIndex = String(Math.round(s * 100));
  }
}
const scheduleMagnify = () => { if (!magnifyFrame) magnifyFrame = requestAnimationFrame(magnify); };
$("thumbs").addEventListener("pointermove", (event) => { pointerY = event.clientY; scheduleMagnify(); });
$("thumbs").addEventListener("pointerleave", () => { pointerY = null; scheduleMagnify(); });
$("thumbs").addEventListener("scroll", scheduleMagnify, { passive: true });

function updateBadges() {
  const changedSlides = new Set(showChanges ? changesNow().map((c) => c.slide) : []);
  for (const thumb of $("thumbs").children) {
    const n = Number(thumb.dataset.n);
    thumb.classList.toggle("changedThumb", changedSlides.has(n));
    thumb.title = changedSlides.has(n) ? "這頁剛改過" : "";
    const count = items.filter((i) => i.slide === n).length;
    let badge = thumb.querySelector("b");
    if (!count) {
      if (badge) badge.remove();
      continue;
    }
    if (!badge) thumb.append((badge = el("b")));
    badge.textContent = count;
  }
}

async function showSlide(n) {
  finishNotes();
  const target = Math.min(Math.max(n, 1), server.count);
  const direction = Math.sign(target - current);
  current = target;
  const response = await fetch(`/api/slide/${current}`);
  if (!response.ok) return;
  slide = await response.json();
  slide.notes = notesSaver.get(current)?.text ?? slide.notes;     // typed here a moment ago, still on its way
  selection = null;
  $("notesSaved").textContent = "";
  $("showPrev").hidden = !slide.hasPrev;
  markVersion(false);
  $("revert").hidden = !server.canRevert;
  $("slideNo").replaceChildren(el("b", "", String(current)), document.createTextNode(` / ${server.count}`));
  setSlideImage(`/img/${current}?v=${server.version}`, direction);
  for (const thumb of $("thumbs").children) {
    thumb.classList.toggle("current", Number(thumb.dataset.n) === current);
  }
  const active = $("thumbs").querySelector(".current");
  if (active) active.scrollIntoView({ block: "nearest", inline: "nearest" });
  drawOverlay();
  drawNotes();
  drawSelection();
  renderChanges();
}

// Fades the old slide out and slides the new one in from the side it comes from.
// Crossfade: a copy of the old slide sits on top and slowly fades away once the new
// one has loaded, so the picture never dims or flashes.
function setSlideImage(src) {
  const img = $("slideImg");
  if (img.getAttribute("src") === src) return;
  document.querySelectorAll("#stage .ghost").forEach((g) => g.remove());
  let ghost = null;
  if (img.complete && img.naturalWidth) {
    ghost = img.cloneNode();
    ghost.removeAttribute("id");
    ghost.className = "ghost";
    img.after(ghost);
  }
  img.onload = () => {
    // the picture's shape, for style.css to keep the slide no taller than the window allows
    $("stage").style.setProperty("--slide-ratio", (img.naturalWidth / img.naturalHeight).toFixed(4));
    if (!ghost) return;
    requestAnimationFrame(() => ghost.classList.add("out"));
    ghost.addEventListener("transitionend", () => ghost.remove(), { once: true });
    setTimeout(() => ghost.remove(), 900);
  };
  img.src = src;
}

// 改N sits beside its frame, on the blank part of the line, so it covers no words. Where the slide
// ends before there is room for it, it goes in the frame's corner instead (.inside).
function seatLabels() {
  const labels = [...$("overlay").querySelectorAll(".changed span")];
  labels.forEach((label) => label.classList.remove("inside"));
  const edge = $("stage").getBoundingClientRect().right;
  const tight = labels.filter((label) => label.getBoundingClientRect().right > edge);
  tight.forEach((label) => label.classList.add("inside"));
}
new ResizeObserver(seatLabels).observe($("stage"));

function place(node, box) {
  const [x, y, w, h] = box;
  node.style.left = (x / server.width) * 100 + "%";
  node.style.top = (y / server.height) * 100 + "%";
  node.style.width = (w / server.width) * 100 + "%";
  node.style.height = (h / server.height) * 100 + "%";
}

const shapeInfo = (s) => ({ id: s.id, name: s.name, kind: s.kind, box: s.box });
const sameCell = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

function drawOverlay() {
  const overlay = $("overlay");
  overlay.replaceChildren();
  if (showingPrevious) return;
  // Large shapes first so small ones stay clickable on top of them.
  const shapes = [...slide.shapes].sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3]);
  for (const shape of shapes) {
    const node = el("div", "shape");
    place(node, shape.box);
    node.pick = { target: "shape", shapes: [shapeInfo(shape)], box: shape.box, text: "" };
    if (selection && selection.target === "shape" && selection.shapes[0].id === shape.id) node.classList.add("selected");
    overlay.append(node);
  }
  for (const shape of shapes) {
    for (const p of shape.paras) {
      const node = el("div", "para");
      place(node, p.box);
      node.pick = { target: "paragraph", shape: shape.id, para: p.para, cell: p.cell || null, text: p.text, box: p.box };
      if (selection && selection.target === "paragraph" && selection.shape === shape.id &&
          selection.para === p.para && sameCell(selection.cell, p.cell)) node.classList.add("selected");
      overlay.append(node);
    }
  }
  if (selection && selection.target === "region") {
    const node = el("div", "drag");
    place(node, selection.box);
    overlay.append(node);
  }
  if (showChanges) {
    const boxes = new Map();   // one frame per place, listing every change made there
    changesNow().forEach((change, index) => {
      if (change.slide !== current) return;
      const box = changeBox(change);
      if (!box) return;
      const key = box.map(Math.round).join(",");
      if (!boxes.has(key)) boxes.set(key, { box, numbers: [] });
      boxes.get(key).numbers.push(index + 1);
    });
    for (const { box, numbers } of boxes.values()) {
      const node = el("div", "changed" + (numbers.includes(focusChange) ? " focus" : ""));
      place(node, box);
      node.append(el("span", "", "改" + numbers.join(",")));
      overlay.append(node);
    }
    seatLabels();
  }
  items.forEach((item, index) => {
    if (item.slide !== current || !item.box) return;
    const mark = el("div", "mark", String(index + 1));
    mark.style.left = (item.box[0] / server.width) * 100 + "%";
    mark.style.top = (item.box[1] / server.height) * 100 + "%";
    overlay.append(mark);
  });
}

// click = pick the thing under the pointer; drag = mark a region
let dragStart = null;
let dragNode = null;

function pointOnSlide(event) {
  const r = $("overlay").getBoundingClientRect();
  const clamp = (v) => Math.min(Math.max(v, 0), 1);
  return {
    x: clamp((event.clientX - r.left) / r.width) * server.width,
    y: clamp((event.clientY - r.top) / r.height) * server.height,
    cx: event.clientX, cy: event.clientY,
  };
}

$("overlay").addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || showingPrevious) return;
  dragStart = { ...pointOnSlide(event), node: event.target };
  $("overlay").setPointerCapture(event.pointerId);
});

$("overlay").addEventListener("pointermove", (event) => {
  if (!dragStart) return;
  const p = pointOnSlide(event);
  if (!dragNode && Math.hypot(p.cx - dragStart.cx, p.cy - dragStart.cy) < 6) return;
  if (!dragNode) {
    dragNode = el("div", "drag");
    $("overlay").append(dragNode);
  }
  place(dragNode, [Math.min(p.x, dragStart.x), Math.min(p.y, dragStart.y),
                   Math.abs(p.x - dragStart.x), Math.abs(p.y - dragStart.y)]);
});

$("overlay").addEventListener("pointerup", (event) => {
  if (!dragStart) return;
  if (dragNode) {
    const p = pointOnSlide(event);
    const box = [Math.min(p.x, dragStart.x), Math.min(p.y, dragStart.y),
                 Math.abs(p.x - dragStart.x), Math.abs(p.y - dragStart.y)];
    // A shape counts as inside when at least 40% of it is covered by the box.
    const covered = slide.shapes.filter((s) => {
      const w = Math.min(box[0] + box[2], s.box[0] + s.box[2]) - Math.max(box[0], s.box[0]);
      const h = Math.min(box[1] + box[3], s.box[1] + s.box[3]) - Math.max(box[1], s.box[1]);
      return w > 0 && h > 0 && w * h >= 0.4 * Math.max(s.box[2] * s.box[3], 1);
    });
    const text = covered.flatMap((s) => s.paras.map((q) => q.text)).join(" / ").slice(0, 300);
    selection = { target: "region", box, shapes: covered.map(shapeInfo), text };
  } else {
    selection = dragStart.node.pick || null;
  }
  dragStart = null;
  dragNode = null;
  keepDetail();
  drawOverlay();
  drawNotes();
  drawSelection();
  if (selection) $("comment").focus({ preventScroll: true });
});

// ---- speaker notes --------------------------------------------------------
function splitSentences(text) {
  return text.split(/(?<=[。！？!?\n])|(?<=\.\s)/).filter((s) => s.length);
}

function drawNotes() {
  const box = $("notes");
  box.hidden = editingNotes;
  $("notesText").hidden = !editingNotes;
  $("editNotes").replaceChildren(svg(editingNotes ? "check" : "edit", 14), editingNotes ? "完成" : "直接修改");
  box.replaceChildren();
  const text = slide.notes || "";
  if (!text.trim()) {
    box.append(el("span", "hint", "這一頁沒有講稿"));
    return;
  }
  const noteChanges = showChanges ? changesNow().filter((c) => c.slide === current && c.kind === "講稿" && c.after) : [];
  let number = 0;
  for (const part of splitSentences(text)) {
    if (!part.trim()) {
      box.append(document.createTextNode(part));
      continue;
    }
    number += 1;
    const span = el("span", "sentence");
    const sentence = number;
    span.dataset.n = sentence;
    const trimmed = part.trim();
    const noted = items.filter((i) => i.slide === current && i.target === "notes" && i.sentence === sentence);
    const picked = selection && selection.target === "notes" && selection.sentence === sentence ? selection : null;
    // A picked word (or one already commented on) is wrapped in <mark>; otherwise plain text.
    const phrase = picked?.phrase ? [picked.text, "phrase"] : noted.find((i) => i.phrase) ? [noted.find((i) => i.phrase).text, "notedPhrase"] : null;
    const at = phrase ? part.indexOf(phrase[0]) : -1;
    if (at >= 0) {
      span.append(document.createTextNode(part.slice(0, at)), el("mark", phrase[1], phrase[0]),
                  document.createTextNode(part.slice(at + phrase[0].length)));
    } else {
      span.textContent = part;
    }
    if (noted.some((i) => !i.phrase)) span.classList.add("noted");
    if (noteChanges.some((c) => c.after.includes(trimmed) || trimmed.includes(c.after.trim()))) span.classList.add("changedText");
    if (picked) span.classList.add("selected");
    if (picked?.phrase) span.classList.add("hasPhrase");
    span.onclick = () => {
      if (pickedWords) return;           // the mouse-up just picked a word; keep it
      selection = { target: "notes", sentence, text: trimmed };
      keepDetail();
      drawOverlay();
      drawNotes();
      drawSelection();
      $("comment").focus({ preventScroll: true });
    };
    box.append(span);
  }
}

// Drag (mouse) or long-press (touch) over words = comment on just those words.
// A plain click on a sentence = comment on the whole sentence.
let pickedWords = false;
function pickWords() {
  const range = window.getSelection();
  const text = String(range).trim();
  if (!text || !range.anchorNode || !$("notes").contains(range.anchorNode)) return;
  const node = range.anchorNode.nodeType === 1 ? range.anchorNode : range.anchorNode.parentElement;
  const sentence = node.closest(".sentence");
  if (!sentence) return;
  selection = { target: "notes", sentence: Number(sentence.dataset.n), text: text.slice(0, 200), phrase: true,
                context: sentence.textContent.trim() };
  range.removeAllRanges();
  pickedWords = true;
  setTimeout(() => (pickedWords = false), 0);    // after the click that follows mouse-up
  keepDetail();
  drawOverlay();
  drawNotes();
  drawSelection();
  $("comment").focus({ preventScroll: true });
}
$("notes").addEventListener("mouseup", pickWords);
$("notes").addEventListener("touchend", () => setTimeout(pickWords, 350));

// ---- typing straight into the notes: saved as you type -------------------------
// Saves each key's newest value a moment after the last change, and at once on flush(). One save
// at a time; what changed meanwhile goes out next, and a save that failed is tried again, so
// nothing typed is dropped. get(key): the value still on its way; sending: a save is running.
// saveAll(): everything typed so far is saved now, or it throws why not (the retries go on). Call
// it before anything that would leave what is typed behind: another deck, a rename, a revert.
// failure: what a message about a failed save says first; error.reason is then the why alone.
// keep: a sessionStorage key. What is not saved yet waits there too, so it is still in line when the
// page loads again (the program restarts for new settings); flush() then sends it out.
function autosaver(save, { wait = 2000, retry = 8000, failure = "", keep = "", saved, failed } = {}) {
  const unsaved = new Map(keep ? JSON.parse(sessionStorage.getItem(keep) || "[]") : []);
  const remember = () => {
    if (!keep) return;
    if (unsaved.size) sessionStorage.setItem(keep, JSON.stringify([...unsaved]));
    else sessionStorage.removeItem(keep);
  };
  let timer = null, last = Promise.resolve(), sending = 0, problem = null;
  const why = (error) => {
    const reason = error?.message || "請稍候再試。";
    return Object.assign(new Error(failure + reason), { reason, settings: error?.settings });
  };
  const soon = (ms) => { clearTimeout(timer); timer = setTimeout(flush, ms); };
  function flush() {
    clearTimeout(timer);
    for (const [key, value] of unsaved) {
      last = last.then(async () => {
        if (unsaved.get(key) !== value) return;       // saved already, or newer words are in line
        sending += 1;
        try {
          await save(key, value);
          if (unsaved.get(key) === value) unsaved.delete(key);
          remember();
          problem = null;
          saved?.(key);
        } catch (error) {
          if (!problem) failed?.(why(error));      // said once; the retries go on quietly
          problem = error;
          soon(retry);
        } finally {
          sending -= 1;
        }
      });
    }
    return last;
  }
  return {
    later(key, value) { unsaved.set(key, value); remember(); soon(wait); },
    flush,
    async saveAll() {
      await flush();
      if (unsaved.size) throw why(problem);
    },
    get: (key) => unsaved.get(key),
    get sending() { return sending > 0; },
    get busy() { return unsaved.size > 0; },
  };
}

const notesSaver = autosaver(async (n, { deck, text }) => {
  if (deck !== server.deck) return;      // another presentation is open now: not this one's notes
  const { version } = await post("/api/edit", { ops: [{ op: "set_notes", slide: n, text }] });
  if (version === seenVersion + 1) seenVersion = version;     // our own save: nothing to show again
  $("revert").hidden = false;
}, {
  failure: "無法儲存講稿。",      // then why, as macOS says it: 無法儲存文件「…」。
  keep: "unsavedNotes",
  saved: () => { if (!notesSaver.busy) $("notesSaved").textContent = "已儲存"; },
  failed: (error) => {
    $("notesSaved").textContent = "還沒儲存";
    fail(error);
  },
});
// The desktop app asks this before the program behind the page stops: "" when everything is saved,
// otherwise why not (before quitting it then lets the user choose; a restart takes it along).
window.saveNow = () => notesSaver.saveAll().then(() => "", (error) => error.reason);

$("notesText").oninput = () => {
  notesSaver.later(current, { deck: server.deck, text: $("notesText").value });
  $("notesSaved").textContent = "儲存中…";
};
// Leaving the editor (完成, another slide, 送出): what was typed is saved, never dropped.
function finishNotes() {
  if (!editingNotes) return;
  editingNotes = false;
  slide.notes = $("notesText").value;
  notesSaver.flush();
}
$("editNotes").onclick = () => {
  if (editingNotes) {
    finishNotes();
  } else {
    editingNotes = true;
    $("notesText").value = slide.notes || "";
  }
  drawNotes();
  if (editingNotes) $("notesText").focus();
};
$("notesText").addEventListener("keydown", (event) => {
  const done = event.key === "Escape" || ((event.metaKey || event.ctrlKey) && event.key === "Enter");
  if (!done || event.isComposing) return;
  event.preventDefault();
  $("editNotes").click();
});

// ---- what Claude changed ----------------------------------------------------
const KINDS = {
  "文字": { color: "text", icon: "text" },
  "講稿": { color: "notes", icon: "notes" },
  "圖片": { color: "image", icon: "image" },
  "字級": { color: "size", icon: "fontSize" },
  "位置": { color: "box", icon: "move" },
  "大小": { color: "box", icon: "resize" },
  "位置與大小": { color: "box", icon: "move" },
  "頁數": { color: "other", icon: "pages" },
};

// The server reports moves and resizes together; name the one that actually happened.
function kindName(change) {
  if (change.kind === "投影片文字") return "文字";
  if (change.kind !== "位置大小") return change.kind;
  const [x0, y0, w0, h0] = numbers(change.before), [x1, y1, w1, h1] = numbers(change.after);
  const moved = x0 !== x1 || y0 !== y1, sized = w0 !== w1 || h0 !== h1;
  return moved && sized ? "位置與大小" : sized ? "大小" : "位置";
}

function icon(name) {
  const info = KINDS[name] || { color: "other", icon: "shape" };
  const node = el("i", "ico " + info.color);
  node.append(svg(info.icon, 11));
  return node;
}

// Where on the slide a change is: the changed paragraph if it can be found, else the whole shape.
function changeBox(change, shapes = slide && slide.shapes) {
  if (!shapes || change.shape == null) return null;
  const shape = shapes.find((s) => String(s.id) === String(change.shape));
  if (!shape) return null;
  if (change.kind === "投影片文字" && change.after) {
    const parts = change.after.split(" / ").map((t) => t.trim());
    const paras = shape.paras.filter((p) => parts.includes(p.text.trim()));
    if (paras.length) {
      const x0 = Math.min(...paras.map((p) => p.box[0])), y0 = Math.min(...paras.map((p) => p.box[1]));
      const x1 = Math.max(...paras.map((p) => p.box[0] + p.box[2]));
      const y1 = Math.max(...paras.map((p) => p.box[1] + p.box[3]));
      return [x0, y0, x1 - x0, y1 - y0];
    }
  }
  return shape.box;
}

// Word-level diff: English words and numbers stay whole, other characters one by one.
function tokens(text) {
  return text.match(/[A-Za-z0-9_'’.\-]+|\s+|./gsu) || [];
}

function wordDiff(before, after) {
  const a = tokens(before), b = tokens(after);
  if (a.length * b.length > 250000) return [["del", before], ["ins", after]];
  const dp = Array.from({ length: a.length + 1 }, () => new Int32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  const push = (kind, text) => {
    if (out.length && out[out.length - 1][0] === kind) out[out.length - 1][1] += text;
    else out.push([kind, text]);
  };
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push("same", a[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) push("del", a[i++]);
    else push("ins", b[j++]);
  }
  while (i < a.length) push("del", a[i++]);
  while (j < b.length) push("ins", b[j++]);
  return out;
}

const numbers = (text) => (String(text).match(/-?\d+(\.\d+)?/g) || []).map(Number);

// A cut-out of one shape from a slide image, as a CSS background.
function crop(src, box, cls) {
  const node = el("div", "crop " + cls);
  const [x, y, w, h] = box;
  node.style.aspectRatio = `${Math.max(w, 1)} / ${Math.max(h, 1)}`;
  node.style.backgroundImage = `url("${src}")`;
  node.style.backgroundSize = `${(server.width / Math.max(w, 1)) * 100}% auto`;
  const px = server.width - w > 0 ? (x / (server.width - w)) * 100 : 0;
  const py = server.height - h > 0 ? (y / (server.height - h)) * 100 : 0;
  node.style.backgroundPosition = `${px}% ${py}%`;
  return node;
}

function changeBody(change, shapes) {
  const box = el("div", "diff");
  if (change.kind === "圖片") {
    const where = changeBox(change, shapes);
    if (where && change.slide === current && slide.hasPrev) {
      const wrap = el("div", "compare");
      const a = el("figure"), b = el("figure");
      a.append(crop(`/prev/${change.slide}?v=${server.version}`, where, "before"), el("figcaption", "", "修改前"));
      b.append(crop(`/img/${change.slide}?v=${server.version}`, where, "after"), el("figcaption", "", "修改後"));
      wrap.append(a, el("span", "arrow", "→"), b);
      return wrap;
    }
    box.append(el("span", "", "圖片換過了"));
    return box;
  }
  if (change.kind === "字級") {
    const [from] = numbers(change.before), [to] = numbers(change.after);
    const wrap = el("div", "sizes");
    const a = el("span", "a from", "Aa"), b = el("span", "a to", "Aa");
    a.style.fontSize = Math.min(from || 14, 28) + "px";
    b.style.fontSize = Math.min(to || 14, 28) + "px";
    wrap.append(a, el("small", "", `${from} pt`), el("span", "", "→"), b, el("small", "", `${to} pt`));
    return wrap;
  }
  if (change.kind === "位置大小") {
    const [x0, y0, w0, h0] = numbers(change.before), [x1, y1, w1, h1] = numbers(change.after);
    const wrap = el("div", "deltas");
    const add = (d, pos, neg) => { if (d) wrap.append(el("span", "", `${d > 0 ? pos : neg} ${Math.abs(d)} pt`)); };
    add(x1 - x0, "→ 右移", "← 左移");
    add(y1 - y0, "↓ 下移", "↑ 上移");
    add(w1 - w0, "↔ 加寬", "↔ 縮窄");
    add(h1 - h0, "↕ 加高", "↕ 縮矮");
    if (!wrap.children.length) wrap.append(el("span", "", "位置微調"));
    return wrap;
  }
  if (change.kind === "頁數") {
    box.append(el("del", "", change.before), document.createTextNode(" → "), el("ins", "", change.after));
    return box;
  }
  if (!change.before) {
    box.append(el("ins", "", change.after));
    return box;
  }
  if (!change.after) {
    box.append(el("del", "", change.before));
    return box;
  }
  const parts = wordDiff(change.before, change.after);
  const same = parts.filter(([kind, text]) => kind === "same" && text.trim()).reduce((n, [, t]) => n + t.length, 0);
  const pieces = parts.filter(([kind]) => kind !== "same").length;
  // Heavily rewritten: inline marks get choppy, so show the old and new sentence on two lines.
  if (same < 0.6 * change.after.length || pieces > 6) {
    box.classList.add("twoLines");
    box.append(el("span", "tag", "前"), el("del", "", change.before),
               el("span", "tag", "後"), el("ins", "", change.after));
    return box;
  }
  for (const [kind, text] of parts) {
    box.append(kind === "same" ? document.createTextNode(text) : el(kind, "", text));
  }
  return box;
}

function renderChanges() {
  const changes = changesNow();
  $("changes").hidden = !(showChanges && changes.length);
  $("openChanges").hidden = showChanges || !changes.length;
  setLabel($("openChanges"), "eye", `顯示剛才的 ${changes.length} 處修改`);
  if (!changes.length) return;

  const pages = new Set(changes.map((c) => c.slide).filter(Boolean));
  $("changeStats").replaceChildren(el("b", "", String(changes.length)), document.createTextNode("處・"),
                                   el("b", "", String(pages.size)), document.createTextNode("頁"));
  const counts = new Map();
  for (const c of changes) counts.set(kindName(c), (counts.get(kindName(c)) || 0) + 1);
  $("changeKinds").replaceChildren(...[...counts].map(([name, n]) => {
    const chip = el("span", "kind");
    chip.append(icon(name), document.createTextNode(name), el("b", "", String(n)));
    return chip;
  }));
  $("changeReply").textContent = server.reply || "";

  const list = $("changeList");
  list.replaceChildren();
  changes.forEach((change, index) => {
    const li = el("li");
    li.style.animationDelay = `${Math.min(index, 8) * 40}ms`;
    const head = el("div", "head");
    head.append(icon(kindName(change)), el("span", "", kindName(change)),
                el("span", "chip page", change.slide ? `第 ${change.slide} 頁` : "整份"), el("span", "no", `改${index + 1}`));
    li.append(head, changeBody(change));
    if (change.slide) {
      li.onclick = async () => {
        focusChange = index + 1;
        if (change.slide !== current) await showSlide(change.slide);
        else drawOverlay();
      };
    }
    if (change.slide === current) li.classList.add("here");
    list.append(li);
  });
}

function setShowChanges(on) {
  showChanges = on;
  focusChange = null;
  renderChanges();
  updateBadges();
  if (slide) {
    drawOverlay();
    drawNotes();
  }
}
$("closeChanges").onclick = () => setShowChanges(false);
$("openChanges").onclick = () => setShowChanges(true);

// ---- comments -----------------------------------------------------------
function rangeName(item) {
  if (item.scopes) return item.scopes.map((s) => s.name.split(" › ").pop()).join("、");
  return item.range ? `第 ${item.range[0]}–${item.range[1]} 頁` : "整份簡報";
}

function targetIcon(item) {
  if (item.target === "deck") return "flow";
  if (item.target === "paragraph") return "text";
  if (item.target === "notes") return "notes";
  if (item.target === "region") return "region";
  if (item.target === "shape") return item.shapes[0].kind === "picture" ? "image" : "shape";
  return "slide";
}

function targetName(item) {
  if (item.target === "deck") return "整體方向";
  if (item.target === "paragraph") return "文字";
  if (item.target === "notes") return item.phrase ? `講稿第 ${item.sentence} 句的詞` : `講稿第 ${item.sentence} 句`;
  if (item.target === "region") return "框選區域";
  if (item.target === "shape") return item.shapes[0].kind === "picture" ? "圖片" : "物件";
  return "整頁";
}

function drawSelection() {
  const box = $("selection");
  box.replaceChildren();
  if (mode === "global") return;
  const info = { ...(selection || { target: "slide" }), slide: current };
  const target = el("span", "chip" + (selection ? " on" : ""));
  target.append(svg(targetIcon(info), 12), document.createTextNode(targetName(info)));
  box.append(el("span", "chip page", `第 ${current} 頁`), target);
  if (info.text) {
    const quote = el("span", "quote", info.text);
    quote.title = info.text;
    box.append(quote);
  }
  if (selection) {
    const clear = el("button", "icon");
    clear.append(svg("close", 14));
    clear.title = "取消選取（改成整頁）";
    clear.onclick = () => {
      selection = null;
      drawOverlay();
      drawNotes();
      drawSelection();
    };
    box.append(clear);
  }
}

function renderList(flashLast = false) {
  const list = $("list");
  list.replaceChildren();
  $("queue").hidden = !items.length;
  $("queueCount").textContent = items.length;
  items.forEach((item, index) => {
    const li = el("li");
    if (flashLast && index === items.length - 1) li.classList.add("new");
    const body = el("div", "body");
    const meta = el("div", "meta");
    const kind = el("span", "chip" + (item.target === "deck" ? " global" : ""));
    kind.append(svg(targetIcon(item), 12), document.createTextNode(targetName(item)));
    if (item.target === "deck") {
      li.classList.add("globalItem");
      const range = el("span", "chip page", rangeName(item));
      range.title = range.textContent;
      meta.append(kind, range);
    } else {
      meta.append(el("span", "chip page", `第 ${item.slide} 頁`), kind);
    }
    if (item.text) meta.append(el("span", "quote", item.text));
    const num = el("span", "num", String(index + 1));

    if (index === editingIndex) {
      li.classList.add("editing");
      const box = el("textarea");
      box.rows = 3;
      box.value = item.comment;
      const saveEdit = () => {
        const text = box.value.trim();
        if (!text) return box.focus();
        item.comment = text;
        editingIndex = null;
        refreshItems();
      };
      const cancelEdit = () => {
        editingIndex = null;
        renderList();
      };
      box.onkeydown = (event) => {
        if (event.key === "Escape") cancelEdit();
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          saveEdit();
        }
      };
      const ok = el("button", "primary", "儲存");
      ok.onclick = saveEdit;
      const cancel = el("button", "", "取消");
      cancel.onclick = cancelEdit;
      const row = el("div", "row");
      row.append(ok, cancel);
      body.append(meta, box, row);
      li.append(num, body);
      list.append(li);
      setTimeout(() => box.focus({ preventScroll: true }), 0);
      return;
    }
    body.append(meta, el("span", "text", item.comment));
    body.title = "點一下跳到這一頁，雙擊修改";
    body.onclick = () => { if (item.slide && item.slide !== current) showSlide(item.slide); };
    body.ondblclick = () => {
      editingIndex = index;
      renderList();
    };
    const acts = el("div", "acts");
    const edit = el("button", "icon");
    edit.append(svg("edit", 14));
    edit.title = "修改這則意見";
    edit.onclick = () => {
      editingIndex = index;
      renderList();
    };
    const remove = el("button", "icon del");
    remove.append(svg("trash", 14));
    remove.title = "刪除";
    remove.onclick = () => {
      const [removed] = items.splice(index, 1);
      if (editingIndex !== null && editingIndex > index) editingIndex -= 1;
      refreshItems();
      toast("已刪除一則意見", false, 5000, ["復原", () => {
        items.splice(Math.min(index, items.length), 0, removed);
        refreshItems();
      }]);
    };
    acts.append(edit, remove);
    li.append(num, body, acts);
    list.append(li);
  });
  $("send").disabled = !items.length;
  $("sendText").textContent = items.length ? `送出 ${items.length} 則意見` : "送出";
}

function refreshItems(flashLast = false) {
  save();
  renderList(flashLast);
  updateBadges();
  if (slide) {
    drawOverlay();
    drawNotes();
  }
}

function addComment() {
  const comment = $("comment").value.trim();
  if (!comment) {
    toast("先寫一下哪裡不好");
    $("comment").focus();
    return false;
  }
  if (mode === "global") {
    const scopes = pickedScopes();
    items.push({ target: "deck", slide: 0, scopes: scopes.length ? scopes : null, comment });
  } else {
    items.push({ ...(selection || { target: "slide" }), slide: current, comment });
  }
  $("comment").value = "";
  selection = null;
  refreshItems(true);
  drawSelection();
  return true;
}

$("add").onclick = addComment;
$("send").onclick = async () => {
  if ($("comment").value.trim()) addComment();
  if (editingIndex !== null) {        // keep an edit that was not saved yet
    const box = document.querySelector("#list li.editing textarea");
    if (box && box.value.trim() && items[editingIndex]) items[editingIndex].comment = box.value.trim();
    editingIndex = null;
  }
  if (!items.length) return;
  try {
    await notesSaver.saveAll();      // Claude reads the file: what was typed is in it first
  } catch (error) {
    return fail(error);
  }
  try {
    const result = await post("/api/submit", { annotations: items });
    const n = items.length;
    items = [];
    server.changes = [];     // the server clears them too; the old marks are no longer needed
    setShowChanges(false);
    refreshItems();
    toast(result.listening ? `已送出 ${n} 則意見，Claude 開始處理` : `已送出 ${n} 則。請到聊天室打「改」`, false, 4000);
  } catch (error) {
    toast(`無法送出意見。${error.message}`, true, 5000);
  }
};

function drawTags() {
  $("tags").replaceChildren(...(mode === "global" ? GLOBAL_TAGS : TAGS).map((tag) => {
    const button = el("button", "", tag);
    button.onclick = () => {
      const box = $("comment");
      box.value = box.value ? `${box.value}，${tag}` : tag;
      box.focus();
    };
    return button;
  }));
}

function setMode(next) {
  mode = next;
  const global = mode === "global";
  Kit.choose($("mode"), mode);
  $("composer").classList.toggle("global", global);
  $("scopes").hidden = !global;
  drawPlaceholder();
  $("comment").rows = global ? 4 : 3;
  if (global) loadStructure();
  selection = null;
  drawTags();
  drawSelection();
  if (slide) drawOverlay();
  $("comment").focus({ preventScroll: true });
}
function drawPlaceholder() {
  $("comment").placeholder = mode === "global"
    ? `想達成什麼目的？例如：每個知識點之間用 flow chart 串起來（${ADD_KEY} 加入）`
    : `寫下意見…（${ADD_KEY} 加入）`;
}
drawPlaceholder();

// Picking a place on the slide means a detailed comment, so switch back to 精修.
function keepDetail() {
  if (mode !== "global" || !selection) return;
  const picked = selection;
  setMode("detail");
  selection = picked;
}
$("mode").addEventListener("choose", (event) => setMode(event.detail.value));
drawTags();

// ---- picking parts of the deck for 整體方向 ----------------------------------
// The deck's own outline (parts → sections), read from its Outline slides, so the
// user picks "Algorithm" or one of its sections instead of page numbers.
let structure = null;          // {parts: [{name, range, children: [{name, range, children}]}]}
let structureVersion = null;
const pickedKeys = new Set();  // "2" = a whole part, "2.1" = one section

let structureAsked = false;     // the user asked Claude to work out the parts
const structureKey = () => `${server.version}:${server.structureStamp || 0}`;

async function loadStructure() {
  if (structure && structureVersion === structureKey()) return drawScopes();
  try {
    structure = await (await fetch("/api/structure")).json();
    if (structureVersion !== null) pickedKeys.clear();   // the outline may have changed
    if (structure.source === "claude" && structureAsked) {
      structureAsked = false;
      toast("Claude 整理好章節了");
    }
    structureVersion = structureKey();
  } catch (error) {
    structure = { parts: [] };
  }
  drawScopes();
}

const pagesOf = ([a, b]) => (a === b ? `第 ${a} 頁` : `第 ${a}–${b} 頁`);

function scopeChip(label, key, range, tip) {
  const chip = el("button", "scope" + (pickedKeys.has(key) ? " on" : ""));
  chip.append(el("span", "", label), el("small", "", range[0] === range[1] ? `${range[0]}` : `${range[0]}–${range[1]}`));
  chip.title = `${pagesOf(range)}${tip ? "\n" + tip : ""}`;
  chip.onclick = () => {
    if (pickedKeys.has(key)) pickedKeys.delete(key);
    else {
      pickedKeys.add(key);
      // A part and its own sections are never picked together.
      for (const k of [...pickedKeys]) {
        if (k !== key && (k.startsWith(key + ".") || key.startsWith(k + "."))) pickedKeys.delete(k);
      }
    }
    drawScopes();
  };
  return chip;
}

function drawScopes() {
  const box = $("scopes");
  box.replaceChildren();
  const parts = (structure && structure.parts) || [];
  const all = el("button", "scope whole" + (pickedKeys.size ? "" : " on"));
  all.append(svg("pages", 13), el("span", "", "整份簡報"));
  all.onclick = () => { pickedKeys.clear(); drawScopes(); };
  box.append(all);
  if (structure && structure.source === "titles") {
    // No sections and no Outline slides: offer to let Claude read the deck once.
    const ask = el("div", "askStructure");
    const button = el("button", "ghost small");
    button.append(svg("flow", 14), document.createTextNode(structureAsked ? "Claude 整理中…" : "讓 Claude 整理章節"));
    button.disabled = structureAsked;
    button.title = "這份簡報沒有可辨識的大綱，下面先依標題分組。按這裡讓 Claude 讀一次大綱，分成大段與小節（之後會記住）。";
    button.onclick = async () => {
      try {
        const result = await post("/api/structure/request");
        structureAsked = true;
        drawScopes();
        toast(result.listening ? "已請 Claude 整理章節" : "已送出。請到聊天室打「改」", false, 4000);
      } catch (error) {
        fail(error);
      }
    };
    ask.append(button);
    box.append(ask);
  }
  parts.forEach((part, i) => {
    const group = el("div", "scopeGroup");
    const head = scopeChip(part.name, String(i), part.range,
                           (part.children || []).map((c) => c.name).join("、"));
    head.classList.add("part");
    group.append(head);
    const sections = (part.children || []).map((sec, j) =>
      scopeChip(sec.name, `${i}.${j}`, sec.range, (sec.children || []).map((t) => t.name).join("、")));
    if (sections.length) group.append(Kit.branches(sections));
    box.append(group);
  });
}

function pickedScopes() {
  const parts = (structure && structure.parts) || [];
  return [...pickedKeys].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((key) => {
    const [i, j] = key.split(".").map(Number);
    const part = parts[i];
    if (j === undefined) return { name: part.name, range: part.range };
    const sec = part.children[j];
    return { name: `${part.name} › ${sec.name}`, range: sec.range };
  });
}

// ---- voice --------------------------------------------------------------
// The program on this computer records, so no browser microphone permission is needed.
let recordingSlide = null;   // slide number while recording, otherwise null
let micBusy = false;

function showRecording(on) {
  $("mic").classList.toggle("recording", on);
  setLabel($("mic"), on ? "stop" : "mic", on ? "說完了" : "說話");
}

// Why 說話 cannot record yet; a click goes to settings › 語音 (desktop app) or explains (browser).
const MIC_UNAVAILABLE = {
  off: "還沒設定語音：按一下去設定",
  offline: "連不上語音伺服器：按一下看設定",
  error: "語音模型沒有載入：按一下看設定",
  loading: "語音模型載入中…",
};

async function toggleMic() {
  const voice = server.features ? server.features.voice : "off";
  if (recordingSlide === null && voice !== "ready") {
    if (voice === "loading") $("micMsg").textContent = "語音模型載入中，請稍候…";
    else if (window.desktop?.openSettings) window.desktop.openSettings("voice");
    else {
      const dictation = server.platform === "darwin" ? "按兩下 Fn（🌐）鍵開啟聽寫" : "按 Win + H";
      $("micMsg").textContent = `語音還沒設定好。要用講的可以${dictation}`;
    }
    return;
  }
  if (micBusy) return;
  micBusy = true;
  try {
    if (recordingSlide === null) {
      await post("/api/record/start");
      recordingSlide = current;
      showRecording(true);
      $("micMsg").textContent = "錄音中…（Ctrl + M 結束，最長 3 分鐘）";
    } else {
      const slideAtStart = recordingSlide;
      recordingSlide = null;
      showRecording(false);
      $("micMsg").textContent = "辨識中…";
      const result = await post(`/api/record/stop?slide=${slideAtStart}`);
      if (result.text) {
        const box = $("comment");
        box.value = box.value ? box.value + result.text : result.text;
        box.focus({ preventScroll: true });
        $("micMsg").textContent = "";
        toast(`辨識完成（${result.seconds} 秒）`);
      } else {
        $("micMsg").textContent = server.platform === "darwin"
          ? `沒有聽到聲音。請確認「系統設定 > 隱私權與安全性 > 麥克風」允許了執行${server.appName}的程式（App 或終端機），以及「聲音 > 輸入」選對了麥克風。`
          : "沒有聽到聲音。請確認 Windows 的預設麥克風。";
      }
    }
  } catch (error) {
    recordingSlide = null;
    showRecording(false);
    $("micMsg").textContent = `無法錄音。${error.message}`;
  } finally {
    micBusy = false;
  }
}
$("mic").onclick = toggleMic;

// Tell the program the user is here. With a shared speech server this keeps the model loaded
// while the page is in use, and loads it again after the server unloaded it for being idle.
let lastWake = 0;
function wakeVoice() {
  const voice = server.features ? server.features.voice : "off";
  if ((voice !== "ready" && voice !== "error") || Date.now() - lastWake < 60000) return;
  lastWake = Date.now();
  post("/api/voice/wake").catch(() => {});
}
document.addEventListener("pointerdown", wakeVoice, true);
document.addEventListener("keydown", wakeVoice, true);

// Closing or reloading the page releases the microphone.
window.addEventListener("pagehide", () => {
  if (recordingSlide !== null) {
    fetch("/api/record/cancel", { method: "POST", headers: { "X-Annotator": "1" }, keepalive: true });
  }
});

// ---- toolbar and keys ---------------------------------------------------
$("prevSlide").onclick = () => showSlide(current - 1);
$("nextSlide").onclick = () => showSlide(current + 1);
// 修改前／修改後: which version of the slide is shown
function markVersion(previous) {
  showingPrevious = previous;
  Kit.choose($("showPrev"), previous ? "before" : "after");
  $("prevBadge").hidden = !previous;
}
function showVersion(previous) {
  if (previous === showingPrevious) return;
  markVersion(previous);
  setSlideImage(`/${previous ? "prev" : "img"}/${current}?v=${server.version}`);
  drawOverlay();
}
$("showPrev").addEventListener("choose", (event) => showVersion(event.detail.value === "before"));
// A question before something hard to undo: the desktop app asks natively (a verb on the button);
// in a browser tab, the browser's own box.
async function ask({ message, detail, ok }) {
  if (window.desktop?.confirm) return window.desktop.confirm({ message, detail, ok });
  return confirm(detail ? `${message}\n${detail}` : message);
}

$("revert").onclick = async () => {
  try {
    await notesSaver.saveAll();      // what is typed goes in first, so the revert is not undone after
  } catch (error) {
    return fail(error);
  }
  if (!await ask({ message: "退回上一版？", detail: "這一輪的修改會全部還原。", ok: "退回" })) return;
  try {
    await post("/api/revert");
  } catch (error) {
    fail(error);
  }
};
// 重新讀取: the toolbar's button, and 檔案 › 重新讀取 in the desktop app's menu bar (window.reloadDeck).
async function reloadDeck() {
  if (!server.deck) return;
  setStatus("busy", "重新讀取中…");
  try {
    await post("/api/reload");
  } catch (error) {
    fail(error);
  }
}
$("reload").onclick = reloadDeck;

document.addEventListener("keydown", (event) => {
  if (!server.deck) return;      // the start page: only the open panel, which the keyboard reaches as usual
  if (event.ctrlKey && event.key.toLowerCase() === "m") {
    event.preventDefault();
    toggleMic();
  } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.isComposing) {
    if (event.target.id === "notesText") return;      // there it means 完成
    event.preventDefault();
    addComment();
    $("comment").focus({ preventScroll: true });
  } else if (!["TEXTAREA", "INPUT"].includes(event.target.tagName) && !openDialog.open && slide) {
    // ← → and ↑ ↓ change the slide (↑ ↓ no longer scroll the slide list; it follows the slide)
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (step && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const next = Math.min(Math.max(current + step, 1), server.count);
      // keyboard focus follows the slide, so the frame is only ever on the current one
      if (document.activeElement?.classList.contains("thumb")) {
        $("thumbs").querySelector(`[data-n="${next}"]`)?.focus({ preventScroll: true });
      }
      showSlide(next);
    }
  }
});

// ---- open a deck ----------------------------------------------------------
const openDialog = $("openDialog");
const DAY = 24 * 60 * 60 * 1000;      // milliseconds

// When a presentation was last used (seconds since 1970), said as shortly as it can be: by the
// clock for today and yesterday, by the date before that.
function when(seconds) {
  const then = new Date(seconds * 1000);
  const now = new Date();
  const midnight = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const daysAgo = Math.round((midnight(now) - midnight(then)) / DAY);
  const clock = then.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (daysAgo === 0) return `今天 ${clock}`;
  if (daysAgo === 1) return `昨天 ${clock}`;
  const sameYear = then.getFullYear() === now.getFullYear();
  return then.toLocaleDateString("zh-TW", { year: sameYear ? undefined : "numeric", month: "numeric", day: "numeric" });
}

// The presentations opened before, newest first: a click opens one.
async function showRecent() {
  try {
    const { decks } = await (await fetch("/api/recent")).json();
    $("recentList").replaceChildren(...decks.map((deck) => {
      const folder = deck.path.split(/[\\/]/).slice(-2, -1)[0] || "";
      const button = el("button", "recentItem");
      button.type = "button";
      button.title = deck.path;
      button.append(svg("slide"), el("strong", "", deck.name), el("small", "", folder), el("time", "", when(deck.used)));
      button.onclick = () => choose(() => deck.path);
      const item = el("li");
      item.append(button);
      return item;
    }));
    $("recentNone").hidden = decks.length > 0;
  } catch (error) {
    $("recentList").replaceChildren();
    $("recentNone").hidden = false;
  }
}

function say(text, error = false) {
  $("openMsg").textContent = text;
  $("openMsg").classList.toggle("error", error);
}

function openDeckDialog() {
  say("");
  $("startName").textContent = server.appName || "";
  // the system's own file window, by its own name on each system
  setLabel($("browse"), "folder", server.platform === "win32" ? "從檔案總管選擇…" : "從 Finder 選擇…");
  // over the presentation that is open; with none open it is the page itself (showStart)
  if (!openDialog.open) {
    server.deck ? openDialog.showModal() : openDialog.show();
    openDialog.focus();     // the panel, not its first button: no focus ring on a button nobody chose
  }
  showRecent();
}
$("openDeck").onclick = openDeckDialog;
$("openClose").onclick = () => openDialog.close();

// Opens the presentation `where` resolves to (null: none chosen), one at a time. The panel says what
// is going on: `asking` while the user picks one, then that rendering it takes a while.
function choose(where, asking = "") {
  return Kit.busy($("browse"), async () => {
    say(asking);
    try {
      const path = await where();
      if (!path) return say("");
      await notesSaver.saveAll();      // this presentation's notes first, or it stays open
      say("正在用 PowerPoint 轉成圖片，簡報越長越久，請稍候…");
      const result = await post("/api/open", { path });
      await poll();
      openDialog.close();
      toast(`已開啟 ${server.name || result.deck}`);      // the presentation's name, as the toolbar shows it
    } catch (error) {
      say(error.message, true);
    }
  });
}
$("browse").onclick = () => choose(async () => (await post("/api/pick")).path, "在跳出的視窗選一份簡報…");

// For the desktop app (File > Open, a file dropped on the window or the Dock icon).
window.openDeckPath = (path) => {
  openDeckDialog();
  choose(() => path);
};

// With no presentation open, as every time the app is opened, the window is the open panel alone
// (style.css: body.start). It goes once one is open, whoever opened it (here, or a Claude chat).
let deckShown = null;      // what the desktop app's menu was last told
function showStart(empty) {
  if (deckShown !== !empty) {
    deckShown = !empty;
    window.desktop?.deckOpen?.(deckShown);
  }
  document.body.classList.toggle("start", empty);
  if (empty && !openDialog.open) openDeckDialog();
  if (!empty && openDialog.open && !openDialog.matches(":modal")) openDialog.close();
}

poll();
