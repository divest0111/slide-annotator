"use strict";
// Runs in the window next to the page (the annotator, status.html or setup.html).
const { contextBridge, ipcRenderer, webUtils } = require("electron");
const brand = ipcRenderer.sendSync("brand");       // from app/brand.json, via main.js

// For status.html and setup.html; main.js answers only those pages, except openHelp/openSettings/deckOpen.
contextBridge.exposeInMainWorld("desktop", {
  appName: brand.name,              // in a sentence
  appTitle: brand.title,            // as a window's title: both names
  status: () => ipcRenderer.invoke("status"),
  act: (id) => ipcRenderer.send("act", id),
  setup: (action, params) => ipcRenderer.invoke("setup", action, params),
  onLog: (callback) => ipcRenderer.on("setup-log", (event, line) => callback(line)),
  openHelp: () => ipcRenderer.send("open-help"),     // ? on the annotator page: settings › Claude
  openSettings: (pane) => ipcRenderer.send("open-settings", pane),   // ⚙, or 說話 before speech is set up
  deckOpen: (open) => ipcRenderer.send("deck-open", open),           // 檔案 › 重新讀取 can be used
  // A native question with a verb on its button (HIG: Alerts): resolves true when confirmed.
  confirm: ({ message, detail, ok }) => ipcRenderer.invoke("confirm", { message, detail, ok }),
  // light / dark / follow the system, for every window (glass.js shows and changes it)
  appearance: ipcRenderer.sendSync("appearance-get"),
  setAppearance: (mode) => ipcRenderer.send("appearance-set", mode),
  onAppearance: (callback) => ipcRenderer.on("appearance", (event, mode) => callback(mode)),
});

// Reduce Transparency and Increase Contrast, so glass.css can turn the glass solid or outline it.
window.addEventListener("DOMContentLoaded", () => {
  const display = ipcRenderer.sendSync("display-settings");
  document.documentElement.classList.toggle("reduce-transparency", display.reduceTransparency);
  document.documentElement.classList.toggle("increase-contrast", display.increaseContrast);
  // Windows shows its scrollbars all the time: base.css keeps them out of sight there (html.win).
  document.documentElement.classList.toggle("win", process.platform === "win32");
});

// Dropping a .pptx anywhere on the window opens it.
const carriesFiles = (event) => event.dataTransfer && [...event.dataTransfer.types].includes("Files");

window.addEventListener("dragover", (event) => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
});

window.addEventListener("drop", (event) => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  const deck = [...event.dataTransfer.files].find((file) => /\.pptx$/i.test(file.name));
  if (deck) ipcRenderer.send("open-deck", webUtils.getPathForFile(deck));
});
