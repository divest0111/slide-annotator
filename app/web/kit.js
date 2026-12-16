"use strict";
// The kit: the app's controls as parts to build with. Every window uses these; a new control is
// one of them, or is added here. A page does not write its own.
//
//   Kit.button({ label, icon, kind, title, onClick })      a button. kind: any of base.css's, e.g.
//                                                          "primary", "ghost", "icon", "ghost danger", "small"
//   Kit.capsule(buttons, { glass })                        related buttons in one capsule
//   Kit.segmented({ options, value, onChoose, ... })       one choice of a few. options: [{ value, label, icon, title }];
//                                                          even: equal segments filling the width; tabs: a tab bar
//                                                          (an icon over a label); glass: on clear glass
//   Kit.branches(items)                                    what belongs to the item above: put it right after that
//                                                          item, and a line joins each of these to it
//   Kit.busy(button, work, label)                          a button's slow work (an async function): until it ends the
//                                                          button takes no second press, and says `label` if given
//
// How a control looks is base.css (shape, colour) and glass.css (material); how it moves is
// glass.js (the chosen segment's light glides, and lifts off as a lens when held). All three go by
// class, so markup written by hand is the same control:
//
//   <div class="seg" role="radiogroup"><button data-value="a" class="on">A</button><button data-value="b">B</button></div>
//
// A segmented control keeps its own choice, however it was made: a click on a segment (or the lens
// let go over it) marks it chosen and sends "choose" from the control, with the value.
//
//   control.addEventListener("choose", (event) => use(event.detail.value))
//   Kit.choose(control, value)        choose from the program: marks the segment, sends nothing
//   Kit.chosen(control)               the chosen value
//   Kit.flag(control, value, label)   a dot on a segment that needs attention (label says why; false takes it off)
(() => {
  function make(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false || value === "") continue;
      if (key === "class") node.className = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2).toLowerCase(), value);
      else node.setAttribute(key, value === true ? "" : value);
    }
    for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
    return node;
  }
  const icon = (name, size) => name ? window.Icons.make(name, size) : null;
  const names = (...parts) => parts.filter(Boolean).join(" ");

  const button = ({ label, icon: name, iconSize, kind, title, onClick, ...rest }) =>
    make("button", { class: kind, title, onclick: onClick, ...rest }, icon(name, iconSize), label);

  const capsule = (buttons, { glass = true } = {}) => make("div", { class: names("capsule", glass && "lg lg-clear") }, buttons);

  const branches = (items) => make("div", { class: "branches" }, items.map((item) => make("div", {}, item)));

  // ---- segmented control ----------------------------------------------------------------
  const segments = (control) => [...control.children].filter((c) => c.tagName === "BUTTON");
  const chosen = (control) => segments(control).find((s) => s.classList.contains("on"))?.dataset.value;
  function choose(control, value) {
    for (const segment of segments(control)) {
      const on = segment.dataset.value === String(value);
      segment.classList.toggle("on", on);
      segment.setAttribute(segment.getAttribute("role") === "tab" ? "aria-selected" : "aria-checked", String(on));
    }
  }
  function flag(control, value, label) {
    const segment = segments(control).find((s) => s.dataset.value === String(value));
    if (!segment) return;
    const dot = segment.querySelector(":scope > .dot");
    if (!label) dot?.remove();
    else if (!dot) segment.append(make("span", { class: "dot", "aria-label": label }));
  }
  function segmented({ options, value, onChoose, even = false, tabs = false, glass = false, iconSize, label }) {
    const control = make("div", { class: names("seg", even && "even", tabs && "tabs", glass && "lg lg-clear"),
                                  role: tabs ? "tablist" : "radiogroup", "aria-label": label },
      options.map((o) => make("button", { "data-value": o.value, role: tabs ? "tab" : "radio", title: o.title },
        icon(o.icon, o.iconSize || iconSize), o.label)));
    choose(control, value);
    if (onChoose) control.addEventListener("choose", (event) => onChoose(event.detail.value));
    return control;
  }
  async function busy(control, work, label) {
    if (control.classList.contains("busy")) return null;
    const text = label && [...control.childNodes].findLast((node) => node.nodeType === Node.TEXT_NODE);
    const usual = text?.data;
    control.classList.add("busy");
    control.setAttribute("aria-busy", "true");
    if (text) text.data = label;
    try {
      return await work();
    } finally {
      control.classList.remove("busy");
      control.removeAttribute("aria-busy");
      if (text) text.data = usual;
    }
  }
  // one listener for every segmented control there is or will be
  document.addEventListener("click", (event) => {
    const segment = event.target.closest?.(".seg > button");
    if (!segment || segment.disabled || segment.dataset.value === undefined || segment.classList.contains("on")) return;
    const control = segment.parentElement;
    choose(control, segment.dataset.value);
    control.dispatchEvent(new CustomEvent("choose", { bubbles: true, detail: { value: segment.dataset.value } }));
  });
  // controls written in the page say only which segment is chosen (class "on"): the rest follows
  const adopt = () => { for (const control of document.querySelectorAll(".seg")) choose(control, chosen(control)); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", adopt);
  else adopt();

  window.Kit = { button, capsule, segmented, branches, busy, choose, chosen, flag };
})();
