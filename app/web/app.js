"use strict";

const $ = (id) => document.getElementById(id);
const TAGS = ["不通順", "太長，精簡", "看不懂，講白話一點", "排版怪", "換一張圖", "講稿改口語"];

let server = {};          // last /api/state
let current = 1;          // slide number
let slide = null;         // {shapes, notes, hasPrev}
let selection = null;     // what the next comment is about
let items = [];           // comments not yet sent
let showingPrevious = false;
let seenVersion = null;
let editingNotes = false;
let closed = false;       // the user shut the annotator down

const storeKey = () => "annotations:" + server.deck;
const save = () => localStorage.setItem(storeKey(), JSON.stringify(items));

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

// ---- server state -----------------------------------------------------
async function poll() {
  try {
    const next = await (await fetch("/api/state")).json();
    if (closed) return;
    const deckChanged = next.deck !== server.deck;
    server = next;
    updateHeader();
    if (!server.deck) return;
    if (deckChanged) {
      items = JSON.parse(localStorage.getItem(storeKey()) || "[]");
      current = 1;
      seenVersion = null;
    }
    if (server.version !== seenVersion) {
      const isUpdate = seenVersion !== null;
      seenVersion = server.version;
      if (isUpdate && server.changed.length) current = server.changed[0];
      if (isUpdate && server.reply) {
        $("reply").textContent = server.reply;
        $("banner").hidden = false;
      }
      buildThumbs();
      await showSlide(current);
      renderList();
    }
  } catch (error) {
    if (!closed) $("status").textContent = "和程式的連線中斷";
  } finally {
    if (!closed) setTimeout(poll, 1500);
  }
}

function updateHeader() {
  $("deckName").textContent = server.deck || "還沒開啟簡報（請跟 Claude 說要改哪一份）";
  let text = "Claude 尚未監聽";
  if (server.pending) text = server.listening ? "送出中…" : "已送出，請到聊天室打「改」";
  else if (server.inProgress) text = "Claude 修改中…";
  else if (server.listening) text = "● Claude 正在等你的意見";
  if (server.stale) text = "檔案在外部被改過，請按「重新讀取」";
  $("status").textContent = text;

  const voice = server.features ? server.features.voice : "off";
  $("mic").hidden = voice === "off";
  if (voice === "off") $("micMsg").textContent = "沒有安裝語音模組。要用講的可以按 Win + H。";
  else if (voice === "loading") $("micMsg").textContent = "語音模型載入中…";
  else if (voice === "error") $("micMsg").textContent = "語音模型載入失敗，請看 Claude 的伺服器紀錄。";
  else if ($("micMsg").textContent.startsWith("語音模型載入中")) $("micMsg").textContent = "";
}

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

function updateBadges() {
  for (const thumb of $("thumbs").children) {
    const count = items.filter((i) => i.slide === Number(thumb.dataset.n)).length;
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
  current = Math.min(Math.max(n, 1), server.count);
  const response = await fetch(`/api/slide/${current}`);
  if (!response.ok) return;
  slide = await response.json();
  selection = null;
  showingPrevious = false;
  editingNotes = false;
  $("showPrev").textContent = "看修改前";
  $("showPrev").hidden = !slide.hasPrev;
  $("revert").hidden = !server.canRevert;
  $("slideNo").textContent = `${current} / ${server.count}`;
  $("slideImg").src = `/img/${current}?v=${server.version}`;
  for (const thumb of $("thumbs").children) {
    thumb.classList.toggle("current", Number(thumb.dataset.n) === current);
  }
  const active = $("thumbs").querySelector(".current");
  if (active) active.scrollIntoView({ block: "nearest", inline: "nearest" });
  drawOverlay();
  drawNotes();
  drawSelection();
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
    box.append(el("span", "hint", "這一頁沒有講稿。"));
    return;
  }
  let number = 0;
  for (const part of splitSentences(text)) {
    if (!part.trim()) {
      box.append(document.createTextNode(part));
      continue;
    }
    number += 1;
    const span = el("span", "sentence", part);
    const sentence = number;
    const trimmed = part.trim();
    if (items.some((i) => i.slide === current && i.target === "notes" && i.sentence === sentence)) span.classList.add("noted");
    if (selection && selection.target === "notes" && selection.sentence === sentence) span.classList.add("selected");
    span.onclick = () => {
      const marked = String(window.getSelection()).trim();
      selection = { target: "notes", sentence, text: marked || trimmed };
      window.getSelection().removeAllRanges();
      drawOverlay();
      drawNotes();
      drawSelection();
      $("comment").focus({ preventScroll: true });
    };
    box.append(span);
  }
}

$("editNotes").onclick = () => {
  editingNotes = true;
  $("notesText").value = slide.notes || "";
  drawNotes();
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
  } catch (error) {
    alert(error.message);
  }
};

// ---- comments -----------------------------------------------------------
function label(item) {
  const where = `第 ${item.slide} 頁`;
  if (item.target === "paragraph") return `${where}・文字`;
  if (item.target === "notes") return `${where}・講稿第 ${item.sentence} 句`;
  if (item.target === "region") return `${where}・框選區域`;
  if (item.target === "shape") return `${where}・${item.shapes[0].kind === "picture" ? "圖片" : "物件"}`;
  return `${where}・整頁`;
}

function drawSelection() {
  const box = $("selection");
  box.replaceChildren();
  const info = { ...(selection || { target: "slide" }), slide: current };
  const excerpt = info.text ? "：" + info.text.slice(0, 60) + (info.text.length > 60 ? "…" : "") : "";
  box.append(el("span", "", label(info) + excerpt));
  if (selection) {
    const clear = el("button", "", "✕");
    clear.title = "取消選取";
    clear.onclick = () => {
      selection = null;
      drawOverlay();
      drawNotes();
      drawSelection();
    };
    box.append(clear);
  }
}

function renderList() {
  const list = $("list");
  list.replaceChildren();
  items.forEach((item, index) => {
    const li = el("li");
    const body = el("div");
    body.append(el("small", "", `${index + 1}. ${label(item)} ${item.text || ""}`), el("span", "", item.comment));
    body.onclick = () => showSlide(item.slide);
    const remove = el("button", "", "✕");
    remove.title = "刪除";
    remove.onclick = () => {
      items.splice(index, 1);
      refreshItems();
    };
    li.append(body, remove);
    list.append(li);
  });
  $("send").textContent = items.length ? `送出 ${items.length} 則意見` : "送出";
}

function refreshItems() {
  save();
  renderList();
  updateBadges();
  if (slide) {
    drawOverlay();
    drawNotes();
  }
}

function addComment() {
  const comment = $("comment").value.trim();
  if (!comment) {
    $("sendMsg").textContent = "先寫一下哪裡不好。";
    return false;
  }
  items.push({ ...(selection || { target: "slide" }), slide: current, comment });
  $("comment").value = "";
  $("sendMsg").textContent = "";
  selection = null;
  refreshItems();
  drawSelection();
  return true;
}

$("add").onclick = addComment;
$("send").onclick = async () => {
  if ($("comment").value.trim()) addComment();
  if (!items.length) {
    $("sendMsg").textContent = "還沒有任何意見。";
    return;
  }
  try {
    const result = await post("/api/submit", { annotations: items });
    items = [];
    refreshItems();
    $("sendMsg").textContent = result.listening
      ? "已送出，Claude 開始處理。"
      : "已送出。請到左邊聊天室打「改」。";
  } catch (error) {
    $("sendMsg").textContent = "送出失敗：" + error.message;
  }
};

for (const tag of TAGS) {
  const button = el("button", "", tag);
  button.onclick = () => {
    const box = $("comment");
    box.value = box.value ? `${box.value}，${tag}` : tag;
    box.focus();
  };
  $("tags").append(button);
}

// ---- voice --------------------------------------------------------------
// The program on this computer records, so no browser microphone permission is needed.
let recordingSlide = null;   // slide number while recording, otherwise null
let micBusy = false;

function showRecording(on) {
  $("mic").classList.toggle("recording", on);
  $("mic").textContent = on ? "⏹ 說完了" : "🎤 說話";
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
        $("micMsg").textContent = `辨識完成（${result.seconds} 秒），可以直接修改文字。`;
      } else {
        $("micMsg").textContent = "沒有聽到聲音。請確認 Windows 的預設麥克風。";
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

// Closing or reloading the page releases the microphone.
window.addEventListener("pagehide", () => {
  if (recordingSlide !== null) {
    fetch("/api/record/cancel", { method: "POST", headers: { "X-Annotator": "1" }, keepalive: true });
  }
});

// ---- toolbar and keys ---------------------------------------------------
$("prevSlide").onclick = () => showSlide(current - 1);
$("nextSlide").onclick = () => showSlide(current + 1);
$("closeBanner").onclick = () => ($("banner").hidden = true);
$("showPrev").onclick = () => {
  showingPrevious = !showingPrevious;
  $("showPrev").textContent = showingPrevious ? "看修改後" : "看修改前";
  $("slideImg").src = `/${showingPrevious ? "prev" : "img"}/${current}?v=${server.version}`;
  drawOverlay();
};
$("revert").onclick = async () => {
  if (!confirm("退回上一版？最近一次的修改會被還原。")) return;
  try {
    await post("/api/revert");
  } catch (error) {
    alert(error.message);
  }
};
$("reload").onclick = async () => {
  $("status").textContent = "重新讀取中…";
  try {
    await post("/api/reload");
  } catch (error) {
    alert(error.message);
  }
};

// Two clicks, so it is not closed by accident.
let confirmClose = null;
$("shutdown").onclick = async () => {
  const button = $("shutdown");
  if (!confirmClose) {
    button.textContent = "再按一次就關閉";
    confirmClose = setTimeout(() => {
      confirmClose = null;
      button.textContent = "關閉標註台";
    }, 4000);
    return;
  }
  clearTimeout(confirmClose);
  try {
    await post("/api/shutdown");
  } catch (error) {
    alert(error.message);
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
  } else if (event.ctrlKey && event.key === "Enter") {
    addComment();
  } else if (event.target.tagName !== "TEXTAREA" && slide) {
    if (event.key === "ArrowLeft") showSlide(current - 1);
    if (event.key === "ArrowRight") showSlide(current + 1);
  }
});

poll();
