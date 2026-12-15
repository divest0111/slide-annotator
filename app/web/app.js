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
let closed = false;       // the user shut the annotator down

const storeKey = () => "annotations:" + server.deck;
const save = () => localStorage.setItem(storeKey(), JSON.stringify(items));
const changesNow = () => server.changes || [];

// Line icons (Lucide style, 24×24, stroke). Each one is chosen to mean exactly its label.
const ICONS = {
  text: '<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>',
  notes: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M16 13H8"/><path d="M16 17H8"/><path d="M10 9H8"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  fontSize: '<path d="M21 14h-5"/><path d="M16 16v-3.5a2.5 2.5 0 0 1 5 0V16"/><path d="M4.5 13h6"/><path d="m3 16 4.5-9 4.5 9"/>',
  move: '<path d="M5 9l-3 3 3 3"/><path d="M9 5l3-3 3 3"/><path d="M15 19l-3 3-3-3"/><path d="M19 9l3 3-3 3"/><path d="M2 12h20"/><path d="M12 2v20"/>',
  resize: '<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/>',
  pages: '<path d="M15 2H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7Z"/><path d="M4 7v13a2 2 0 0 0 2 2h10"/>',
  region: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/>',
  shape: '<rect x="3" y="3" width="18" height="18" rx="2"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  slide: '<path d="M2 3h20"/><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3"/><path d="m7 21 5-5 5 5"/>',
  reload: '<path d="M21 12a9 9 0 1 1-9-9c2.5 0 4.9 1 6.7 2.7L21 8"/><path d="M21 3v5h-5"/>',
  power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.8 0"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  edit: '<path d="M21.2 6.8a1 1 0 0 0-4-4L3.8 16.2a2 2 0 0 0-.5.8l-1.3 4.4a.5.5 0 0 0 .6.6l4.4-1.3a2 2 0 0 0 .8-.5z"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  send: '<path d="M14.5 21.7a.5.5 0 0 0 .9 0l6.5-19a.5.5 0 0 0-.6-.6l-19 6.5a.5.5 0 0 0 0 .9l7.9 3.2a2 2 0 0 1 1.1 1.1z"/><path d="m21.9 2.1-11 11"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  pointer: '<path d="M4 4.7a.5.5 0 0 1 .7-.7l16 6.5a.5.5 0 0 1 0 .9l-6.1 1.6a2 2 0 0 0-1.5 1.4l-1.6 6.1a.5.5 0 0 1-.9 0z"/>',
  flow: '<rect x="3" y="3" width="8" height="8" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect x="13" y="13" width="8" height="8" rx="2"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.9 4.9 1.4 1.4"/><path d="m17.7 17.7 1.4 1.4"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.3 17.7-1.4 1.4"/><path d="m19.1 4.9-1.4 1.4"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  eye: '<path d="M2.1 12.3a1 1 0 0 1 0-.7 10.8 10.8 0 0 1 19.8 0 1 1 0 0 1 0 .7 10.8 10.8 0 0 1-19.8 0"/><circle cx="12" cy="12" r="3"/>',
};

function svg(name, size = 16) {
  const span = document.createElement("span");
  span.className = "svg";
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
  return span;
}

// <span data-icon="name"></span> in the page becomes the icon.
for (const node of document.querySelectorAll("[data-icon]")) {
  node.replaceWith(svg(node.dataset.icon, Number(node.dataset.size) || 16));
}

// ---- theme ---------------------------------------------------------------
function drawThemeButton() {
  const dark = document.documentElement.classList.contains("dark");
  const button = document.getElementById("theme");
  button.replaceChildren(svg(dark ? "sun" : "moon", 17));
  button.title = dark ? "換成淺色" : "換成深色";
}
document.getElementById("theme").onclick = () => {
  const dark = document.documentElement.classList.toggle("dark");
  localStorage.setItem("theme", dark ? "dark" : "light");
  drawThemeButton();
};
drawThemeButton();

// ---- resizable columns ------------------------------------------------------
// Drag the line between columns to give the slide or the comment panel more room.
(function initResizers() {
  const main = document.querySelector("main");
  const saved = JSON.parse(localStorage.getItem("layout") || "{}");
  const apply = (name, px) => main.style.setProperty(name, px ? `${Math.round(px)}px` : "");
  apply("--thumbs-w", saved.thumbs);
  apply("--side-w", saved.side);
  const MIN_SLIDE = 380;

  for (const [id, side] of [["resizeLeft", "thumbs"], ["resizeRight", "side"]]) {
    const handle = document.getElementById(id);
    let start = null;
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      handle.setPointerCapture(event.pointerId);
      start = { x: event.clientX,
                thumbs: document.getElementById("thumbs").getBoundingClientRect().width,
                side: document.querySelector("aside").getBoundingClientRect().width,
                total: main.getBoundingClientRect().width };
      handle.classList.add("dragging");
      document.body.classList.add("resizing");
    });
    handle.addEventListener("pointermove", (event) => {
      if (!start) return;
      const dx = event.clientX - start.x;
      const room = start.total - 32 - 28 - MIN_SLIDE;     // padding + handles + smallest slide
      if (side === "thumbs") {
        const w = Math.min(Math.max(start.thumbs + dx, 70), Math.min(280, room - start.side));
        apply("--thumbs-w", w);
      } else {
        const w = Math.min(Math.max(start.side - dx, 260), Math.min(760, room - start.thumbs));
        apply("--side-w", w);
      }
    });
    const end = () => {
      if (!start) return;
      start = null;
      handle.classList.remove("dragging");
      document.body.classList.remove("resizing");
      localStorage.setItem("layout", JSON.stringify({
        thumbs: parseFloat(main.style.getPropertyValue("--thumbs-w")) || undefined,
        side: parseFloat(main.style.getPropertyValue("--side-w")) || undefined,
      }));
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    handle.addEventListener("dblclick", () => {
      apply(side === "thumbs" ? "--thumbs-w" : "--side-w", null);
      const layout = JSON.parse(localStorage.getItem("layout") || "{}");
      delete layout[side];
      localStorage.setItem("layout", JSON.stringify(layout));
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
  if (!response.ok) throw new Error(data.error || response.statusText);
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

// ---- server state -----------------------------------------------------
async function poll() {
  try {
    const next = await (await fetch("/api/state")).json();
    if (closed) return;
    const deckChanged = next.deck !== server.deck;
    server = next;
    updateHeader();
    if (!server.deck) return askForDeckWhenEmpty();
    if (deckChanged) {
      items = JSON.parse(localStorage.getItem(storeKey()) || "[]");
      editingIndex = null;
      current = 1;
      seenVersion = null;
    }
    // Claude saved an outline for this deck: refresh the part picker.
    if (mode === "global" && structure && structureVersion !== structureKey()) loadStructure();
    if (server.version !== seenVersion) {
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
    if (!closed) setStatus("warn", "和程式的連線中斷");
  } finally {
    if (!closed) setTimeout(poll, 1500);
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
  $("deckName").textContent = server.deck || "還沒開啟簡報";
  if (server.stale) setStatus("warn", "檔案在外部被改過，按這裡重新讀取");
  else if (server.pending) setStatus("wait", server.listening ? "送出中…" : "已送出，到聊天室打「改」");
  else if (server.inProgress) setStatus("busy", "Claude 修改中");
  else if (server.listening) setStatus("live", "Claude 在線");
  else setStatus("", "Claude 未連線");

  const voice = server.features ? server.features.voice : "off";
  $("mic").hidden = voice === "off" || voice === "offline";
  // Greyed out until the speech model is loaded. A recording in progress can always be stopped.
  $("mic").disabled = voice !== "ready" && recordingSlide === null;
  $("mic").title = voice === "loading" ? "語音模型載入中，載入好就能用" : "";
  if (recordingSlide === null) {
    if (voice === "loading") $("micMsg").textContent = "語音模型載入中，請稍候…";
    else if (voice === "error") $("micMsg").textContent = "語音模型載入失敗，請看 Claude 的伺服器紀錄。";
    else if ($("micMsg").textContent.startsWith("語音模型")) $("micMsg").textContent = "";
  }
  const dictation = server.platform === "darwin" ? "按兩下 Fn（🌐）鍵開啟聽寫" : "按 Win + H";
  $("comment").title = voice === "off" ? `要用講的可以${dictation}`
    : voice === "offline" ? `連不上語音伺服器，連上後「說話」按鈕會自己出現。現在要用講的可以${dictation}` : "";
}
$("status").onclick = () => { if (server.stale) $("reload").click(); };

// ---- slides -------------------------------------------------------------
function buildThumbs() {
  const box = $("thumbs");
  box.replaceChildren();
  for (let n = 1; n <= server.count; n++) {
    const button = el("button", "thumb" + (n === current ? " current" : ""));
    button.dataset.n = n;
    const img = el("img");
    img.loading = "lazy";
    img.style.aspectRatio = `${server.width} / ${server.height}`;   // keeps its size before it loads
    img.src = `/img/${n}?v=${server.version}`;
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
  const target = Math.min(Math.max(n, 1), server.count);
  const direction = Math.sign(target - current);
  current = target;
  const response = await fetch(`/api/slide/${current}`);
  if (!response.ok) return;
  slide = await response.json();
  selection = null;
  showingPrevious = false;
  editingNotes = false;
  $("showPrev").hidden = !slide.hasPrev;
  $("showPrev").classList.remove("before");
  $("prevBadge").hidden = true;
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
    if (!ghost) return;
    requestAnimationFrame(() => ghost.classList.add("out"));
    ghost.addEventListener("transitionend", () => ghost.remove(), { once: true });
    setTimeout(() => ghost.remove(), 900);
  };
  img.src = src;
}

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
  $("notesEditor").hidden = !editingNotes;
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

$("editNotes").onclick = () => {
  editingNotes = true;
  $("notesText").value = slide.notes || "";
  drawNotes();
  $("notesText").focus();
};
$("cancelNotes").onclick = () => {
  editingNotes = false;
  drawNotes();
};
$("saveNotes").onclick = async () => {
  try {
    await post("/api/edit", { ops: [{ op: "set_notes", slide: current, text: $("notesText").value }] });
    editingNotes = false;
    drawNotes();
    toast("講稿已儲存");
  } catch (error) {
    toast(error.message, true, 5000);
  }
};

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
      meta.append(kind, el("span", "chip page", rangeName(item)));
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
    const result = await post("/api/submit", { annotations: items });
    const n = items.length;
    items = [];
    server.changes = [];     // the server clears them too; the old marks are no longer needed
    setShowChanges(false);
    refreshItems();
    toast(result.listening ? `已送出 ${n} 則意見，Claude 開始處理` : `已送出 ${n} 則。請到聊天室打「改」`, false, 4000);
  } catch (error) {
    toast("送出失敗：" + error.message, true, 5000);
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
  $("modeDetail").classList.toggle("on", !global);
  $("modeGlobal").classList.toggle("on", global);
  $("composer").classList.toggle("global", global);
  $("scopes").hidden = !global;
  $("comment").placeholder = global
    ? "想達成什麼目的？例如：每個知識點之間用 flow chart 串起來，讓老師看得出脈絡（Ctrl + Enter 加入）"
    : "寫下意見…（Ctrl + Enter 加入）";
  $("comment").rows = global ? 4 : 3;
  if (global) loadStructure();
  selection = null;
  drawTags();
  drawSelection();
  if (slide) drawOverlay();
  $("comment").focus({ preventScroll: true });
}
// Picking a place on the slide means a detailed comment, so switch back to 精修.
function keepDetail() {
  if (mode !== "global" || !selection) return;
  const picked = selection;
  setMode("detail");
  selection = picked;
}
$("modeDetail").onclick = () => setMode("detail");
$("modeGlobal").onclick = () => setMode("global");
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
        toast(error.message, true, 5000);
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
    const subs = el("div", "scopeSubs");
    (part.children || []).forEach((sec, j) => {
      subs.append(scopeChip(sec.name, `${i}.${j}`, sec.range, (sec.children || []).map((t) => t.name).join("、")));
    });
    if (subs.children.length) group.append(subs);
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

async function toggleMic() {
  if (micBusy || (recordingSlide === null && server.features.voice !== "ready")) return;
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
          ? "沒有聽到聲音。請確認「系統設定 > 隱私權與安全性 > 麥克風」允許了執行標註台的程式（例如終端機），以及「聲音 > 輸入」選對了麥克風。"
          : "沒有聽到聲音。請確認 Windows 的預設麥克風。";
      }
    }
  } catch (error) {
    recordingSlide = null;
    showRecording(false);
    $("micMsg").textContent = "錄音失敗：" + error.message;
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
$("showPrev").onclick = () => {
  showingPrevious = !showingPrevious;
  $("showPrev").classList.toggle("before", showingPrevious);
  $("prevBadge").hidden = !showingPrevious;
  setSlideImage(`/${showingPrevious ? "prev" : "img"}/${current}?v=${server.version}`);
  drawOverlay();
};
$("revert").onclick = async () => {
  if (!confirm("退回上一版？最近一次的修改會被還原。")) return;
  try {
    await post("/api/revert");
  } catch (error) {
    toast(error.message, true, 5000);
  }
};
$("reload").onclick = async () => {
  setStatus("busy", "重新讀取中…");
  try {
    await post("/api/reload");
  } catch (error) {
    toast(error.message, true, 5000);
  }
};

// Two clicks, so it is not closed by accident.
let confirmClose = null;
$("shutdown").onclick = async () => {
  const button = $("shutdown");
  if (!confirmClose) {
    setLabel(button, "power", "再按一次關閉");
    button.classList.add("danger", "armed");
    confirmClose = setTimeout(() => {
      confirmClose = null;
      setLabel(button, "power", "關閉");
      button.classList.remove("danger", "armed");
    }, 4000);
    return;
  }
  clearTimeout(confirmClose);
  try {
    await post("/api/shutdown");
  } catch (error) {
    toast(error.message, true, 5000);
    return;
  }
  closed = true;
  document.body.replaceChildren(
    el("p", "goodbye", "標註台已關閉，這個分頁可以關掉了。要再用的時候，跟 Claude 說「打開標註台」。"));
};

document.addEventListener("keydown", (event) => {
  if (closed) return;
  if (event.ctrlKey && event.key.toLowerCase() === "m" && !$("mic").hidden) {
    event.preventDefault();
    toggleMic();
  } else if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.isComposing) {
    if (event.target.id === "notesText") return;
    event.preventDefault();
    addComment();
    $("comment").focus({ preventScroll: true });
  } else if (event.target.tagName !== "TEXTAREA" && slide) {
    if (event.key === "ArrowLeft") showSlide(current - 1);
    if (event.key === "ArrowRight") showSlide(current + 1);
  }
});

// ---- open a deck ----------------------------------------------------------
const openDialog = $("openDialog");

async function showRecent() {
  try {
    const { decks } = await (await fetch("/api/recent")).json();
    const list = $("recentList");
    list.replaceChildren();
    for (const deck of decks) {
      const item = el("li");
      const button = el("button", "recentItem");
      button.type = "button";
      button.append(el("strong", "", deck.name), el("span", "", deck.path));
      button.onclick = () => { $("openPath").value = deck.path; $("openForm").requestSubmit(); };
      item.append(button);
      list.append(item);
    }
    $("recentBox").hidden = decks.length === 0;
  } catch (error) {
    $("recentBox").hidden = true;
  }
}

function openDeckDialog() {
  $("openMsg").textContent = "";
  $("openMsg").classList.remove("error");
  if (!openDialog.open) openDialog.showModal();
  showRecent();
  $("openPath").focus();
}
$("openDeck").onclick = openDeckDialog;
$("openClose").onclick = () => openDialog.close();

$("browse").onclick = async () => {
  const button = $("browse");
  button.disabled = true;
  $("openMsg").textContent = "請在跳出的視窗選擇簡報…";
  try {
    const { path } = await post("/api/pick");
    if (path) $("openPath").value = path;
    $("openMsg").textContent = "";
  } catch (error) {
    $("openMsg").textContent = error.message;
  } finally {
    button.disabled = false;
  }
};

$("openForm").onsubmit = async (event) => {
  event.preventDefault();
  const path = $("openPath").value.trim().replace(/^"|"$/g, "");
  if (!path) {
    $("openMsg").textContent = "請先選擇或貼上 pptx 路徑。";
    return;
  }
  const go = $("openGo");
  go.disabled = true;
  $("openMsg").classList.remove("error");
  $("openMsg").textContent = "正在用 PowerPoint 轉成圖片，簡報越長越久，請稍候…";
  try {
    const result = await post("/api/open", { path });
    openDialog.close();
    toast(`已開啟 ${result.deck}`);
    await poll();
  } catch (error) {
    $("openMsg").classList.add("error");
    $("openMsg").textContent = error.message;
  } finally {
    go.disabled = false;
  }
};

// With no deck open the page is empty, so ask for one right away (once).
let askedForDeck = false;
const askForDeckWhenEmpty = () => {
  if (!askedForDeck && server && !server.deck && !closed) {
    askedForDeck = true;
    openDeckDialog();
  }
};

poll();
