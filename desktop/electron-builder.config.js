// electron-builder settings. The app's name comes from ../app/brand.json, like everywhere else,
// so renaming the app is one edit there (README.md and CLAUDE.md are prose: search those too).
const brand = require("../app/brand.json");

module.exports = {
  appId: `io.github.divest0111.${brand.english.toLowerCase()}`,
  productName: brand.name,
  // The ${...} below are electron-builder's own placeholders, kept literal.
  artifactName: `${brand.english}-\${version}-\${os}-\${arch}.\${ext}`,
  files: ["main.js", "preload.js", "status.html", "setup.html", "setup.js", "pages.css", "ui/**"],
  electronDist: "node_modules/electron/dist",      // the Electron npm installed, not a second download
  electronLanguages: ["en", "zh_TW"],
  extraResources: [
    { from: "stage/program", to: "program" },     // scripts/stage.mjs: the Python program
    { from: "stage/bin", to: "bin" },             // and uv
    { from: ".", to: ".", filter: ["lab.json"] },
  ],
  mac: {
    // Listed under "Open With" for .pptx, never the default (rank). Only here: on Windows the same
    // setting makes the app the default program for .pptx, so build/installer.nsh lists it instead.
    fileAssociations: [{ ext: "pptx", name: "PowerPoint 簡報", role: "Viewer", rank: "Alternate" }],
    category: "public.app-category.productivity",
    identity: "-",                // ad-hoc signature until there is a Developer ID
    hardenedRuntime: false,
    extendInfo: {
      NSAppleEventsUsageDescription: `${brand.name}要請 Microsoft PowerPoint 把投影片轉成圖片。`,
      NSMicrophoneUsageDescription: `按下「說話」時，${brand.name}會用麥克風錄下你的意見。`,
    },
  },
  dmg: { title: `${brand.name} ${brand.english} \${version}` },
  win: { icon: "build/icon.png" },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, shortcutName: brand.name,
          include: "build/installer.nsh" },     // "Open with" for .pptx
};
