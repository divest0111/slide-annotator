"use strict";
// Liquid Glass refraction (with glass.css). For every element with class "lg", an SVG filter bends
// the backdrop near the rim, as through thick glass with rounded edges, and blurs it a little.
// Only Chromium can use an SVG filter as a backdrop-filter; elsewhere glass.css's blur stays.
// Turned off when the system asks to reduce transparency.
(() => {
  // ---- appearance: "system" (follow macOS / Windows), "light" or "dark" ----------------------
  // Pages say data-theme="system". In the desktop app main.js keeps the choice and sets it for every
  // window (nativeTheme), so the pages just follow prefers-color-scheme; in a browser tab the choice
  // is kept in localStorage. window.appearance: get(), set(mode), onChange(callback).
  const root = document.documentElement;
  const MODES = ["system", "light", "dark"];
  const desktop = window.desktop;
  const systemDark = matchMedia("(prefers-color-scheme: dark)");
  let mode = desktop?.appearance || localStorage.getItem("theme") || "system";
  if (!MODES.includes(mode)) mode = "system";
  const listeners = new Set();
  const paint = () => {
    const dark = desktop ? systemDark.matches : mode === "dark" || (mode === "system" && systemDark.matches);
    root.classList.toggle("dark", dark);
    listeners.forEach((callback) => callback(mode));
  };
  if (root.dataset.theme === "system") {
    paint();
    systemDark.addEventListener("change", paint);
    desktop?.onAppearance?.((next) => { mode = next; paint(); });     // changed in another window
  }
  window.appearance = {
    modes: MODES,
    get: () => mode,
    set(next) {
      if (!MODES.includes(next)) return;
      mode = next;
      if (desktop) desktop.setAppearance(next);       // main.js sets it for every window
      else localStorage.setItem("theme", next);
      paint();
    },
    onChange: (callback) => listeners.add(callback),
  };
  // ---- the window in the background: glass recedes (glass.css) -----------------------------
  addEventListener("blur", () => root.classList.add("window-inactive"));
  addEventListener("focus", () => root.classList.remove("window-inactive"));

  // ---- touch light: a glass control lights up under the pointer, most when pressed -----------
  // (glass.css draws it from --px / --py on buttons inside glass, and on glass buttons)
  document.addEventListener("pointermove", (event) => {
    const button = event.target.closest?.(".lg button, button.lg");
    if (!button) return;
    const box = button.getBoundingClientRect();
    button.style.setProperty("--px", `${event.clientX - box.left}px`);
    button.style.setProperty("--py", `${event.clientY - box.top}px`);
  }, { passive: true });

  // ---- segmented controls: the selection glides to the chosen segment, like a drop of glass ----
  // Any element with class "seg" or "modes", or marked data-glide: its child with class "on" is the
  // chosen one.
  const GLIDES = ".seg, .modes, [data-glide]";
  const glides = new WeakMap();
  function glide(group) {
    let drop = glides.get(group);
    if (!drop) {
      drop = document.createElement("span");
      drop.className = "glide";
      drop.setAttribute("aria-hidden", "true");
      group.prepend(drop);
      group.classList.add("gliding");
      glides.set(group, drop);
      new MutationObserver(() => glide(group)).observe(group, { subtree: true, attributeFilter: ["class"] });
      new ResizeObserver(() => glide(group)).observe(group);
      group.addEventListener("pointerdown", (event) => drag(group, drop, event));
    }
    const on = group.querySelector(":scope > .on");
    drop.style.opacity = on ? "1" : "0";
    if (!on) return;
    const x = on.offsetLeft, w = on.offsetWidth;
    if (drop.dataset.x === String(x) && drop.dataset.w === String(w)) return;
    drop.dataset.x = x; drop.dataset.w = w;
    drop.style.transform = `translateX(${x}px)`;
    drop.style.width = `${w}px`;
    drop.style.height = `${on.offsetHeight}px`;
    drop.style.top = `${on.offsetTop}px`;
  }
  // Pressed, the selection lifts off as a lens of clear glass (iOS 26 tab bars): a little larger
  // than the bar, standing out above and below it, it follows the pointer a touch behind and shows
  // what is under it larger, bent and colour-split at its rim; the segments under it light up.
  // Let go, it settles on the nearest segment and picks it. A tap is the same, without the slide.
  // Keyboard choice is unchanged (the segments are buttons).
  // The lens is glass like any other (class "lg", refraction below), and so it sits on the page,
  // not in the group: glass inside glass sees only the group's own layer, not what is behind it.
  // sizes measured on iOS 26 (Threads' tab bar, held): 1.26 of the selection's width, 1.2 of the bar's height
  const LENS_WIDTH = 1.26, LENS_HEIGHT = 1.2, LENS_LAG = .32;     // lag: the share of the way it closes each frame
  let lens = null;                              // one per page, shown while a selection is held

  function drag(group, drop, event) {
    const on = group.querySelector(":scope > .on");
    if (event.button !== 0 || group.classList.contains("dragging") || !on ||
        matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const items = [...group.children].filter((c) => c !== drop && c.tagName === "BUTTON" && !c.disabled);
    if (!items.length) return;
    event.preventDefault();
    const bar = group.getBoundingClientRect(), chosen = on.getBoundingClientRect();
    const width = Math.round(chosen.width * LENS_WIDTH), height = Math.round(bar.height * LENS_HEIGHT);
    const top = Math.round(bar.top + (bar.height - height) / 2);
    const barRadius = parseFloat(getComputedStyle(group).borderTopLeftRadius) || 0;
    const radius = barRadius >= bar.height / 2 - 1 ? height / 2 : barRadius * LENS_HEIGHT;   // a capsule stays one
    if (!lens) {
      lens = document.createElement("span");
      lens.className = "lg lg-lens";
      lens.setAttribute("aria-hidden", "true");
      document.body.append(lens);
    }
    lens.getAnimations().forEach((a) => a.cancel());
    Object.assign(lens.style, { width: `${width}px`, height: `${height}px`, top: `${top}px`,
      borderRadius: `${radius}px`, opacity: "" });
    const nearest = (x) => items.reduce((best, item) => {
      const r = item.getBoundingClientRect(), d = Math.abs(x - (r.left + r.width / 2));
      return d < best.d ? { item, d } : best;
    }, { item: null, d: Infinity }).item;
    const centres = items.map((item) => { const r = item.getBoundingClientRect(); return r.left + r.width / 2; });
    let left = 0, goal = 0, frame = 0;
    const put = () => {
      lens.style.left = `${Math.round(left)}px`;
      // every segment whose middle is under the lens looks chosen, the nearest one always
      const middle = left + width / 2, near = nearest(middle);
      items.forEach((item, i) => item.classList.toggle("under", item === near || Math.abs(centres[i] - middle) < width * .42));
      // the hidden drop keeps up, so on letting go it glides on from here
      drop.style.transform = `translateX(${middle - bar.left - group.clientLeft - drop.offsetWidth / 2}px)`;
    };
    const follow = () => {
      left += (goal - left) * LENS_LAG;
      if (Math.abs(goal - left) < .4) left = goal;
      put();
      frame = left === goal ? 0 : requestAnimationFrame(follow);
    };
    const place = (x, jump) => {
      goal = Math.min(Math.max(x - width / 2, bar.left - 6), bar.right - width + 6);
      if (jump) { left = goal; put(); } else if (!frame) frame = requestAnimationFrame(follow);
    };
    // the lens's own edges in it, for growing out of and shrinking into a segment
    const inset = (r) => `inset(${r.top - top}px ${left + width - r.right}px ${top + height - r.bottom}px ${r.left - left}px round ${
      parseFloat(getComputedStyle(drop).borderTopLeftRadius) || 0}px)`;

    try {
      group.setPointerCapture(event.pointerId);
    } catch {
      // a pointer the browser no longer tracks: the drag still works while it stays over the group
    }
    group.classList.add("dragging");
    place(event.clientX, true);
    lens.classList.add("lifted");
    window.liquidGlass?.refresh(lens);        // its refraction, sized to it, coming on as it lifts
    lens.animate([{ clipPath: inset(chosen) }, { clipPath: `inset(0 round ${radius}px)` }],
      { duration: 280, easing: "cubic-bezier(.3, 1.3, .5, 1)" });

    const move = (e) => place(e.clientX);
    const end = (e) => {
      group.removeEventListener("pointermove", move);
      group.removeEventListener("pointerup", end);
      group.removeEventListener("pointercancel", end);
      cancelAnimationFrame(frame);
      const target = e.type === "pointerup" ? nearest(goal + width / 2) : null;      // where the pointer is
      for (const item of items) item.classList.remove("under");
      group.classList.remove("dragging");
      delete drop.dataset.x;
      delete drop.dataset.w;
      // the lens sinks back into the drop, which glides on to the chosen segment
      const into = (target || on).getBoundingClientRect();
      lens.animate([{ clipPath: `inset(0 round ${radius}px)`, opacity: 1 }, { clipPath: inset(into), opacity: 0 }],
        { duration: 220, easing: "ease-in" }).finished.then(() => lens.classList.remove("lifted"), () => {});
      if (target && !target.classList.contains("on")) target.click();
      else glide(group);
    };
    group.addEventListener("pointermove", move);
    group.addEventListener("pointerup", end);
    group.addEventListener("pointercancel", end);
  }

  const findGlides = (root) => {
    for (const group of root.querySelectorAll ? root.querySelectorAll(GLIDES) : []) glide(group);
  };

  const startGlides = () => {
    findGlides(document);
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1 && !n.closest(".glide")) {
        if (n.matches(GLIDES)) glide(n);
        findGlides(n);
      }
    }).observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startGlides);
  else startGlides();

  // ---- refraction (Chromium only) ---------------------------------------------------------
  if (!window.chrome) return;
  const NS = "http://www.w3.org/2000/svg";
  // Two kinds, as Apple describes: small controls are nearly clear (little blur, a thin lens);
  // panels are frostier and narrow the light-to-dark range of what shows through, for legibility.
  // Values from the closest web reproductions (kube.io, Liquid Glass Studio, Aave), see DESIGN.md.
  const CLEAR = { bezel: 14, scale: 30, blur: 1, saturate: 1.6, dispersion: .06, range: 1, glint: .9 };   // small controls
  const PANEL = { bezel: 22, scale: 36, blur: 4, saturate: 1.7, dispersion: .05, range: .86, glint: .75 }; // panels with text
  // the lens a held selection becomes: clear; everything under it larger (measured on iOS: 1.2 to
  // 1.35; 1.2 keeps a label whole inside a lens 1.26 as wide as its segment); a thick rim that
  // bends hard and splits colours there, and only there
  const LENS = { bezel: 16, scale: 56, zoom: 1.2, blur: 0, saturate: 1.4, dispersion: .16, range: 1, glint: 1 };
  const GLINT_WIDTH = .6, GLINT_SIDE = 0;     // px: the bright line on the rim; how much of it the sides keep
  // Large glass is frosted, not lensed (Apple: bigger glass scatters light more softly). Refraction
  // is also the costly part: drawn on every frame for the whole surface, a wide panel alone halves
  // the frame rate. Above this area a surface keeps glass.css's frosted blur, rim and sheen.
  const MAX_LENS_AREA = 200000;     // px²: the side panels pass, the wide notes panel does not
  const defs = document.createElementNS(NS, "svg");
  defs.setAttribute("width", "0");
  defs.setAttribute("height", "0");
  defs.setAttribute("aria-hidden", "true");
  defs.style.position = "absolute";
  const maps = new Map();                   // shape key -> { bend, glint, scale }, shared by equal shapes
  const seen = new WeakMap();               // element -> { id, key }
  let count = 0;

  const reduced = () => document.documentElement.classList.contains("reduce-transparency") ||
    matchMedia("(prefers-reduced-transparency: reduce)").matches;

  // For a rounded rectangle w x h with radius r, two images:
  // - bend: how far each pixel looks inward (red = x, green = y, 128 = none). The rim's profile is a
  //   convex squircle, y = (1 - (1 - x)^4)^(1/4): steep at the edge, meeting the flat middle
  //   smoothly; the bend follows its slope, up to scale / 2 px at the edge, and is zero in the
  //   middle. The image holds the bend relative to the largest; "scale" is the feDisplacementMap
  //   scale that undoes that.
  // - glint: the specular highlight, a hairline along the rim, lit from above and as much from
  //   below, fading round the corners to nothing on the sides.
  function shapeMaps(w, h, r, bezel, scale) {
    const key = `${w}x${h}x${r}x${bezel}x${scale}`;
    if (maps.has(key)) return maps.get(key);
    const make = () => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
    const bendCanvas = make(), glintCanvas = make();
    const bendCtx = bendCanvas.getContext("2d"), glintCtx = glintCanvas.getContext("2d");
    const bend = bendCtx.createImageData(w, h), glint = glintCtx.createImageData(w, h);
    const b = bend.data, gl = glint.data;
    const hx = w / 2 - r, hy = h / 2 - r;
    const offsets = new Float32Array(w * h * 2);
    let most = 0.01;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const px = x + 0.5 - w / 2, py = y + 0.5 - h / 2;
        const qx = Math.abs(px) - hx, qy = Math.abs(py) - hy;
        const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
        const depth = -(out + Math.min(Math.max(qx, qy), 0) - r);       // distance inside the edge
        let nx = 0, ny = 0;                                               // the rim's outward normal
        if (qx > 0 && qy > 0) { nx = Math.sign(px) * qx / out; ny = Math.sign(py) * qy / out; }
        else if (qx > qy) nx = Math.sign(px);
        else ny = Math.sign(py);
        const i = (y * w + x) * 4;
        // bend: the squircle's slope, scaled so the outermost pixels bend the most
        const u = Math.min(Math.max(depth / bezel, 0.001), 1);
        const slope = u >= 1 ? 0 : (1 - u) ** 3 * (1 - (1 - u) ** 4) ** -0.75;
        const m = Math.min(slope / 4, 1);
        const ox = -nx * m * scale / 2, oy = -ny * m * scale / 2;
        offsets[(y * w + x) * 2] = ox;
        offsets[(y * w + x) * 2 + 1] = oy;
        most = Math.max(most, Math.abs(ox), Math.abs(oy));
        // glint: a hairline on the rim, lit from above and as much from below, hardly at all on
        // the sides (measured on iOS 26: Control Center, tab bars)
        const line = Math.max(0, 1 - Math.max(depth, 0) / GLINT_WIDTH);
        if (line > 0) {
          gl[i] = gl[i + 1] = gl[i + 2] = 255;
          gl[i + 3] = Math.round(255 * line * (GLINT_SIDE + (1 - GLINT_SIDE) * Math.abs(ny) ** 3));
        }
      }
    }
    for (let k = 0; k < w * h; k++) {
      b[k * 4] = 128 + 127 * offsets[k * 2] / most;
      b[k * 4 + 1] = 128 + 127 * offsets[k * 2 + 1] / most;
      b[k * 4 + 2] = 128;
      b[k * 4 + 3] = 255;
    }
    bendCtx.putImageData(bend, 0, 0);
    glintCtx.putImageData(glint, 0, 0);
    const result = { bend: bendCanvas.toDataURL(), glint: glintCanvas.toDataURL(), scale: most * 2 * 255 / 254 };
    maps.set(key, result);
    return result;
  }

  // A magnifier, w x h: every pixel looks 1 / zoom of the way out from the middle (a plain ramp).
  function zoomMap(w, h, zoom) {
    const key = `zoom${w}x${h}x${zoom}`;
    if (maps.has(key)) return maps.get(key);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d"), image = ctx.createImageData(w, h), d = image.data;
    const shrink = 1 - 1 / zoom, most = Math.max(w, h) / 2 * shrink;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        d[i] = 128 - 127 * (x + 0.5 - w / 2) * shrink / most;
        d[i + 1] = 128 - 127 * (y + 0.5 - h / 2) * shrink / most;
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    const result = { map: canvas.toDataURL(), scale: most * 2 * 255 / 254 };
    maps.set(key, result);
    return result;
  }

  function apply(el) {
    if (reduced()) {
      el.style.backdropFilter = "";
      return;
    }
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    if (!w || !h) return;
    if (w * h > MAX_LENS_AREA) {
      el.style.backdropFilter = "";
      seen.set(el, { id: seen.get(el)?.id, key: "frosted" });
      return;
    }
    const o = el.classList.contains("lg-lens") ? LENS : el.classList.contains("lg-clear") ? CLEAR : PANEL;
    const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
    const key = `${w}x${h}x${r}x${o.bezel}x${o.scale}x${o.zoom || 1}`;
    const known = seen.get(el);
    if (known?.key === key) return;
    const id = known?.id || `lg${++count}`;
    let filter = defs.querySelector(`#${id}`);
    if (!filter) {
      filter = document.createElementNS(NS, "filter");
      filter.id = id;
      defs.append(filter);
    }
    for (const [name, value] of Object.entries({ x: 0, y: 0, width: w, height: h, filterUnits: "userSpaceOnUse",
      primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" })) filter.setAttribute(name, value);
    // a lens on a small control keeps a flat middle: its rim is at most a quarter of its height
    const thin = o === LENS ? Math.min(1, h * .25 / o.bezel) : 1;
    const { bend, glint, scale } = shapeMaps(w, h, r, o.bezel * thin, o.scale * thin);
    const zoom = o.zoom ? zoomMap(w, h, o.zoom) : null;
    const image = (href, result) =>
      `<feImage href="${href}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="${result}"/>`;
    // Red, green and blue bend by slightly different amounts, as light does through a real lens:
    // a faint colour fringe along the rim, none in the middle (the bend is zero there).
    const channel = (name, k, row) => `
      <feDisplacementMap in="seen" in2="bend" scale="${k}" xChannelSelector="R" yChannelSelector="G" result="d${name}"/>
      <feColorMatrix in="d${name}" type="matrix" values="${row} 0 0 0 1 0" result="${name}"/>`;
    const range = (1 - o.range) / 2;            // panels: narrow the light-to-dark range around the middle
    const lin = `type="linear" slope="${o.range}" intercept="${range}"`;
    filter.innerHTML = `
      ${image(bend, "bend")}
      ${image(glint, "glint")}
      <feGaussianBlur in="SourceGraphic" stdDeviation="${o.blur}" result="soft"/>
      ${zoom ? `${image(zoom.map, "zoom")}
      <feDisplacementMap in="soft" in2="zoom" scale="${zoom.scale}" xChannelSelector="R" yChannelSelector="G" result="seen"/>`
    : `<feOffset in="soft" result="seen"/>`}
      ${channel("r", scale, "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0 ")}
      ${channel("g", scale * (1 - o.dispersion), "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0 ")}
      ${channel("b", scale * (1 - 2 * o.dispersion), "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0 ")}
      <feBlend in="r" in2="g" mode="screen" result="rg"/>
      <feBlend in="rg" in2="b" mode="screen" result="rgb"/>
      <feComponentTransfer in="rgb" result="ranged"><feFuncR ${lin}/><feFuncG ${lin}/><feFuncB ${lin}/></feComponentTransfer>
      <feColorMatrix in="ranged" type="saturate" values="${o.saturate}" result="glass"/>
      <feColorMatrix in="SourceGraphic" type="saturate" values="5" result="vivid"/>
      <feComposite in="vivid" in2="glint" operator="in" result="tinted"/>
      <feComposite in="glint" in2="tinted" operator="arithmetic" k2=".55" k3=".45" result="spec"/>
      <feComposite in="glass" in2="spec" operator="arithmetic" k2="1" k3="${o.glint}"/>`;
    el.style.backdropFilter = `url(#${id})`;
    seen.set(el, { id, key });
    // Glass appears by bending light more and more, not by fading in (Apple: "materializes").
    if (!known && !matchMedia("(prefers-reduced-motion: reduce)").matches) materialize(filter, scale);
  }

  function materialize(filter, full) {
    const bends = [...filter.querySelectorAll("feDisplacementMap")];
    const ratios = bends.map((node) => Number(node.getAttribute("scale")) / full);
    const begin = performance.now(), length = 380;
    const step = (now) => {
      const t = Math.min((now - begin) / length, 1), eased = 1 - (1 - t) ** 3;
      bends.forEach((node, i) => node.setAttribute("scale", String(full * ratios[i] * eased)));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  let pending = new Set(), timer = 0;
  const later = (el) => {
    pending.add(el);
    clearTimeout(timer);
    timer = setTimeout(() => { for (const e of pending) apply(e); pending = new Set(); }, 60);
  };
  const resize = new ResizeObserver((entries) => entries.forEach((e) => later(e.target)));
  const watch = (root) => {
    for (const el of root.querySelectorAll ? root.querySelectorAll(".lg") : []) {
      if (!seen.has(el)) { seen.set(el, null); resize.observe(el); later(el); }
    }
  };
  const start = () => {
    document.body.append(defs);
    watch(document);
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) {
        if (n.classList.contains("lg") && !seen.has(n)) { seen.set(n, null); resize.observe(n); later(n); }
        watch(n);
      }
    }).observe(document.body, { childList: true, subtree: true });
    for (const q of ["(prefers-reduced-transparency: reduce)"]) {
      matchMedia(q).addEventListener("change", () => document.querySelectorAll(".lg").forEach((el) => {
        seen.set(el, null); apply(el);
      }));
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
  window.liquidGlass = { refresh: (el) => { seen.set(el, null); apply(el); } };
})();
