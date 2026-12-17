"use strict";
// kit.html: each part of the kit next to the line that makes it. The line shown is the line run.
(() => {
  const page = document.getElementById("kit");
  const make = (tag, className, ...children) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  };
  const Kit = window.Kit;
  // a row of a panel: what it is, the code (the function's own text), and what the code made
  const part = (title, build) => make("div", "row plain",
    make("div", "", make("b", "", title), make("p", "", make("code", "", String(build).replace(/^\(\) => /, "")))),
    make("div", "actions", build()));
  // parts that are not glass are shown on a glass panel, as in the app; parts that are glass go
  // on the page itself: glass inside glass sees only the panel's own layer, not what is behind it
  const panel = (heading, ...rows) => page.append(make("h2", "", heading), make("div", "group lg", ...rows));
  const onPage = (heading, ...rows) => page.append(make("h2", "", heading), make("div", "group", ...rows));

  panel("外觀",
    part("淺色、深色", () => Kit.segmented({ options: [{ value: "system", label: "跟隨系統" }, { value: "light", label: "淺色" }, { value: "dark", label: "深色" }],
  value: window.appearance.get(), onChoose: (mode) => window.appearance.set(mode) })));

  panel("按鈕  Kit.button",
    part("一般", () => Kit.button({ label: "重新安裝" })),
    part("主要動作（一個畫面一顆）", () => Kit.button({ label: "加入意見", icon: "plus", kind: "primary" })),
    part("安靜的", () => Kit.button({ label: "直接修改", icon: "edit", kind: "ghost" })),
    part("危險的", () => Kit.button({ label: "退回上一版", icon: "undo", kind: "ghost danger" })),
    part("只有圖示", () => Kit.button({ icon: "gear", iconSize: 17, kind: "icon", title: "設定" })),
    part("小的", () => Kit.button({ label: "套用", kind: "small" })),
    part("滑過的說明（任何元素寫 title 就有）", () => Kit.button({ label: "滑過我", title: "說明在這裡：0.4 秒後出現" })),
    part("不能按", () => Kit.button({ label: "說話", icon: "mic", disabled: true })),
    part("要等的（按一下看）", () => Kit.button({ label: "試轉一頁", kind: "primary",
  onClick: (event) => Kit.busy(event.currentTarget, () => new Promise((done) => setTimeout(done, 2000)), "處理中…") })));

  onPage("膠囊  Kit.capsule（玻璃，直接放在頁面上）",
    part("一組相關的按鈕", () => Kit.capsule([Kit.button({ label: "開啟簡報", icon: "folder", kind: "ghost" }),
  Kit.button({ label: "重新讀取", icon: "reload", kind: "ghost" })])),
    part("一組圖示", () => Kit.capsule([Kit.button({ icon: "left", kind: "icon", title: "上一頁" }),
  Kit.button({ icon: "right", kind: "icon", title: "下一頁" })])));

  panel("分段選擇  Kit.segmented（按住會變透鏡，可以拖）",
    part("幾選一", () => Kit.segmented({ options: [{ value: "a", label: "精修" }, { value: "b", label: "整體方向" }, { value: "c", label: "外觀" }], value: "a" })),
    part("帶圖示", () => Kit.segmented({ options: [{ value: "detail", label: "精修", icon: "pointer" }, { value: "global", label: "整體方向", icon: "flow" }], value: "detail" })));

  // "even" fills the width it is given, so it gets a box of its own; and one that reports its choice
  const even = Kit.segmented({ even: true, value: "detail",
    options: [{ value: "detail", label: "精修", icon: "pointer" }, { value: "global", label: "整體方向", icon: "flow" }] });
  const said = make("p", "muted", "選了：detail");
  even.addEventListener("choose", (event) => { said.textContent = `選了：${event.detail.value}`; });
  page.append(make("h2", "", "等寬、填滿（even）；選了什麼（choose 事件）"), make("div", "group lg", make("div", "box", even, said)));

  // branches go right after the item they belong to
  const chip = (label) => Kit.button({ label, kind: "small" });
  page.append(make("h2", "", "分支  Kit.branches（屬於上面那一項的東西，用線接上去）"), make("div", "group lg", make("div", "box",
    make("div", "", chip("Introduction"), Kit.branches([chip("Introduction"), chip("Introduction (Cont'd)"), chip("Contributions")])),
    make("p", "", make("code", "", `[上面那一項], Kit.branches([項目, 項目, 項目])`)))));

  // a list taller than its box: class "scrolls" fades it out towards an edge that hides more
  const lines = make("div", "scrolls demo-scroll", ...Array.from({ length: 14 }, (_, i) => make("div", "", chip(`第 ${i + 1} 項`))));
  page.append(make("h2", "", "會捲動的清單  class=\"scrolls\"（還有東西的那一邊會淡出，捲到底就不淡）"),
    make("div", "group lg", make("div", "box", lines)));

  onPage("玻璃上的分段選擇（直接放在頁面上）",
    part("放在玻璃上", () => Kit.segmented({ glass: true, options: [{ value: "before", label: "修改前" }, { value: "after", label: "修改後" }], value: "after" })),
    part("分頁列", () => Kit.segmented({ tabs: true, glass: true, iconSize: 20, value: "general", options: [{ value: "general", label: "一般", icon: "gear" },
  { value: "powerpoint", label: "PowerPoint", icon: "slide" }, { value: "voice", label: "語音", icon: "mic" }] })),
    part("需要處理的點（Kit.flag）", () => { const bar = Kit.segmented({ tabs: true, glass: true, iconSize: 20, value: "general", options: [
  { value: "general", label: "一般", icon: "gear" }, { value: "voice", label: "語音", icon: "mic" }] }); Kit.flag(bar, "voice", "需要處理"); return bar; }));
})();
