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
  // Every segmented control (class "seg", base.css): its child with class "on" is the chosen one.
  const GLIDES = ".seg";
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
  // than the bar, standing out above and below it, it melts what is under it into its rim, split
  // into colours there; the segments under it look chosen and grow (base.css).
  // It lifts where the selection is and flies to the segment pressed, landing on its middle
  // wherever in it the press was; dragged, it moves as far as the pointer does. Let go, the
  // segment under its middle is chosen at once, and the lens flies on to that segment's middle
  // and sinks back into the selection. So a tap sends it from the old choice to the new one, over
  // the segments between (as on iOS; it never rests off a segment's middle but in a drag).
  // Keyboard choice is unchanged (the segments are buttons).
  // The lens is glass like any other (class "lg", refraction below), and so it sits on the page,
  // not in the group: glass inside glass sees only the group's own layer, not what is behind it.
  // Its size, measured on iOS 26 (Threads' tab bar, held: selection 84 pt wide in a bar 61 pt tall,
  // lens 106 x 73 pt): 1.2 of the bar's height, and wider than a segment by .36 of the bar's
  // height. Both go by the bar's height: a wide segment in a low bar gets a lens that fits it.
  const LENS_WIDER = .36, LENS_HEIGHT = 1.2;
  // It moves on a spring, a little behind and settling with a slight overshoot, and is drawn out
  // along its way by its speed (a fifth longer at most, and half as much thinner).
  // Timed on an iOS 26 screen recording (Threads, a tap four tabs away): half way in about 70 ms,
  // there in about 170, a few points past and back.
  const LENS_PULL = 480, LENS_DRAG = 33;        // per s² and per s: stiffness and damping
  // The spring is worked out in steps this short however long a frame took: in one step of a
  // slow frame (under some 36 a second) it would swing ever wider from side to side.
  const LENS_STEP = 1 / 240, LENS_FRAME_MOST = 1 / 10;       // s
  const LENS_STRETCH = 1 / 8000, LENS_STRETCH_MOST = .2;      // per px/s
  let lens = null;                              // one per page, shown while a selection is held
  let landNow = null;                           // while it flies to its segment after a release: ends that at once

  function drag(group, drop, event) {
    if (event.button !== 0) return;
    landNow?.();                                // a new press takes the lens over
    const on = group.querySelector(":scope > .on");
    if (group.classList.contains("dragging") || !on || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const items = [...group.children].filter((c) => c !== drop && c.tagName === "BUTTON" && !c.disabled);
    if (!items.length) return;
    event.preventDefault();
    const bar = group.getBoundingClientRect(), chosen = on.getBoundingClientRect();
    const rects = items.map((item) => item.getBoundingClientRect());       // before any grows under the lens
    const centres = rects.map((r) => r.left + r.width / 2);
    const first = Math.min(...centres), last = Math.max(...centres);
    const nearest = (x) => centres.reduce((best, c, i) => Math.abs(x - c) < Math.abs(x - centres[best]) ? i : best, 0);
    // as wide as suits the widest segment, so every label fits in its flat middle
    const widest = Math.max(...rects.map((r) => r.width));
    const width = Math.round(widest + bar.height * LENS_WIDER), height = Math.round(bar.height * LENS_HEIGHT);
    const top = Math.round(bar.top + (bar.height - height) / 2);
    const barRadius = parseFloat(getComputedStyle(group).borderTopLeftRadius) || 0;
    const radius = Math.min(barRadius, bar.height / 2) + (height - bar.height) / 2;     // concentric with the bar
    if (!lens) {
      lens = document.createElement("span");
      lens.className = "lg lg-lens";
      lens.setAttribute("aria-hidden", "true");
      document.body.append(lens);
    }
    lens.getAnimations().forEach((a) => a.cancel());
    // the middle its rim keeps out of: the widest label, as large as it gets under the lens
    const zoom = parseFloat(getComputedStyle(group).getPropertyValue("--lens-zoom")) || 1;
    const span = (item) => { const all = document.createRange(); all.selectNodeContents(item); return all.getBoundingClientRect().width; };
    lens.dataset.flat = Math.ceil(Math.max(...items.map(span)) * zoom);
    Object.assign(lens.style, { width: `${width}px`, height: `${height}px`, top: `${top}px`,
      borderRadius: `${radius}px`, opacity: "" });

    // where the lens is (its left edge), where it is going, how fast; "landing": the segment it
    // flies to once let go
    let left = chosen.left + chosen.width / 2 - width / 2, goal = left, speed = 0, frame = 0, before = 0, landing = null;
    const whole = `inset(0 round ${radius}px)`;
    // a segment's edges within the lens, for growing out of it and shrinking into it
    const inset = (r) => `inset(${r.top - top}px ${left + width - r.right}px ${top + height - r.bottom}px ${r.left - left}px round ${
      parseFloat(getComputedStyle(drop).borderTopLeftRadius) || 0}px)`;
    const put = () => {
      const stretch = Math.min(Math.abs(speed) * LENS_STRETCH, LENS_STRETCH_MOST);
      lens.style.left = `${Math.round(left)}px`;
      lens.style.transform = stretch ? `scale(${1 + stretch}, ${1 - stretch / 2})` : "";
      // a segment whose middle is under the lens (not under its rim) looks chosen
      const middle = left + width / 2;
      items.forEach((item, i) => item.classList.toggle("under", Math.abs(centres[i] - middle) < width * .42));
      // the hidden drop keeps up, so it is under the lens when that sinks back into it
      drop.style.transform = `translateX(${middle - bar.left - group.clientLeft - drop.offsetWidth / 2}px)`;
    };
    const land = () => {
      cancelAnimationFrame(frame);
      landNow = null;
      for (const item of items) item.classList.remove("under");
      group.classList.remove("dragging");
      lens.style.transform = "";
      delete drop.dataset.x;
      delete drop.dataset.w;
      glide(group);
      const settled = group.querySelector(":scope > .on");          // the app may have refused the choice
      const into = rects[items.indexOf(settled)] || (settled || on).getBoundingClientRect();
      lens.animate([{ clipPath: whole, opacity: 1 }, { clipPath: inset(into), opacity: 0 }],
        { duration: 200, easing: "ease-in" }).finished.then(() => lens.classList.remove("lifted"), () => {});
    };
    const follow = (now) => {
      for (let rest = before ? Math.min((now - before) / 1000, LENS_FRAME_MOST) : 1 / 60; rest > 0; rest -= LENS_STEP) {
        const dt = Math.min(rest, LENS_STEP);
        speed += ((goal - left) * LENS_PULL - speed * LENS_DRAG) * dt;
        left += speed * dt;
      }
      before = now;
      const there = Math.abs(goal - left) < .4 && Math.abs(speed) < 12;
      if (there) { left = goal; speed = 0; before = 0; }
      put();
      frame = there ? 0 : requestAnimationFrame(follow);
      if (there && landing) land();
    };
    const head = (middle) => {          // its middle never leaves the span from the first segment's to the last's
      goal = Math.min(Math.max(middle, first), last) - width / 2;
      if (!frame) frame = requestAnimationFrame(follow);
    };

    try {
      group.setPointerCapture(event.pointerId);
    } catch {
      // a pointer the browser no longer tracks: the drag still works while it stays over the group
    }
    group.classList.add("dragging");
    put();
    lens.classList.add("lifted");
    window.liquidGlass?.refresh(lens);        // its refraction, sized to it, coming on as it lifts
    lens.animate([{ clipPath: inset(chosen) }, { clipPath: whole }], { duration: 280, easing: "cubic-bezier(.3, 1.3, .5, 1)" });
    // held by where it was pressed: the pressed segment's middle stays as far from the pointer
    const grip = event.clientX - centres[nearest(event.clientX)];
    head(event.clientX - grip);

    const move = (e) => head(e.clientX - grip);
    const end = (e) => {
      group.removeEventListener("pointermove", move);
      group.removeEventListener("pointerup", end);
      group.removeEventListener("pointercancel", end);
      landing = e.type === "pointerup" ? items[nearest(goal + width / 2)] : on;
      landNow = land;
      if (!landing.classList.contains("on")) landing.click();       // chosen at once; the lens is still on its way
      head(landing === on ? chosen.left + chosen.width / 2 : centres[items.indexOf(landing)]);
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
  // How the rim bends, by how far in from the edge (0 at the edge, 1 where the rim ends): the share
  // of the largest bend there.
  // - squircle: the slope of a convex squircle, y = (1 - (1 - x)^4)^(1/4). Steep at the edge, so the
  //   rim shows a small mirror image of what is further in: right for glass that lies still.
  // - melt: falls off as a square. With a bend of half the rim's width at the edge, the rim shows
  //   its own inner half, drawn out wider and wider toward the edge and never mirrored: what is
  //   under the lens runs smoothly into its edge, as on iOS, however thin its strokes.
  const squircle = (u) => Math.min((1 - u) ** 3 * (1 - (1 - u) ** 4) ** -0.75 / 4, 1);
  const melt = (u) => (1 - u) ** 2;
  // the lens a held selection becomes: clear and flat in the middle; a rim (18 of 73 pt on iOS)
  // that melts what is under it into the edge, softly ("haze", px of blur the rim alone gets: the
  // bend takes whole pixels, and drawn out wide they would show as steps), and splits colours
  // there. "fit": the most of the lens's height the rim may take, along the top and bottom (a
  // label stays in the flat middle) and round the two ends (a low lens bends as much there as a
  // tall one), where it also keeps out of the middle the element asks to be left flat (data-flat,
  // px: the widest label, set by the drag above). What is under the lens is larger too, but that
  // is the segments' doing (base.css).
  const LENS = { bezel: 18, scale: 18, rim: melt, fit: { sides: .25, ends: .5 }, haze: 1.2, blur: 0, saturate: 1.4,
    dispersion: .16, range: 1, glint: 1 };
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
  const maps = new Map();                   // shape key -> { bend, glint, veil, scale }, shared by equal shapes
  const seen = new WeakMap();               // element -> { id, key }
  let count = 0;

  const reduced = () => document.documentElement.classList.contains("reduce-transparency") ||
    matchMedia("(prefers-reduced-transparency: reduce)").matches;

  // For a rounded rectangle w x h with radius r, images of its rim, "sides" px wide along the top
  // and bottom and "ends" px wide round the left and right ends:
  // - bend: how far each pixel looks inward (red = x, green = y, 128 = none): at the edge, half of
  //   "reach" times the rim's width there; less further in as the rim's profile says (squircle or
  //   melt, above), none in the middle. The image holds the bend relative to the largest; "scale"
  //   is the feDisplacementMap scale that undoes that.
  // - glint: the specular highlight, a hairline along the rim, lit from above and as much from
  //   below, fading round the corners to nothing on the sides.
  // - veil (when asked for): where the rim is to be softened, its outer half.
  function shapeMaps(w, h, r, sides, ends, reach, rim = squircle, veiled = false) {
    const key = `${w}x${h}x${r}x${sides}x${ends}x${reach}x${rim.name}x${veiled}`;
    if (maps.has(key)) return maps.get(key);
    const make = () => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
    const bendCanvas = make(), glintCanvas = make(), veilCanvas = make();
    const bendCtx = bendCanvas.getContext("2d"), glintCtx = glintCanvas.getContext("2d"), veilCtx = veilCanvas.getContext("2d");
    const bend = bendCtx.createImageData(w, h), glint = glintCtx.createImageData(w, h), veil = veilCtx.createImageData(w, h);
    const b = bend.data, gl = glint.data, ve = veil.data;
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
        // bend: inward along the normal, the most at the edge
        const bezel = sides + (ends - sides) * nx * nx;                    // the rim's width here
        const u = Math.min(Math.max(depth / bezel, 0.001), 1);
        const m = u >= 1 ? 0 : rim(u) * reach * bezel / 2;
        const ox = -nx * m, oy = -ny * m;
        offsets[(y * w + x) * 2] = ox;
        offsets[(y * w + x) * 2 + 1] = oy;
        most = Math.max(most, Math.abs(ox), Math.abs(oy));
        // veil: the outer half of the rim, where the bend draws things out to twice their size and more
        if (veiled) ve[i + 3] = Math.round(255 * Math.min(Math.max(2 - u * 4, 0), 1));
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
    veilCtx.putImageData(veil, 0, 0);
    const result = { bend: bendCanvas.toDataURL(), glint: glintCanvas.toDataURL(), veil: veiled && veilCanvas.toDataURL(),
      scale: most * 2 * 255 / 254 };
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
    const flat = Number(el.dataset.flat) || 0;
    const key = `${w}x${h}x${r}x${o.bezel}x${o.scale}x${flat}`;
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
    const sides = o.fit ? Math.min(o.bezel, h * o.fit.sides) : o.bezel;
    const ends = o.fit ? Math.min(o.bezel, h * o.fit.ends, Math.max(sides, (w - flat) / 2)) : o.bezel;
    const { bend, glint, veil, scale } = shapeMaps(w, h, r, sides, ends, o.scale / o.bezel, o.rim, !!o.haze);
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
      <feOffset in="soft" result="seen"/>
      ${channel("r", scale, "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0 ")}
      ${channel("g", scale * (1 - o.dispersion), "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0 ")}
      ${channel("b", scale * (1 - 2 * o.dispersion), "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0 ")}
      <feBlend in="r" in2="g" mode="screen" result="rg"/>
      <feBlend in="rg" in2="b" mode="screen" result="rgb"/>
      <feComponentTransfer in="rgb" result="ranged"><feFuncR ${lin}/><feFuncG ${lin}/><feFuncB ${lin}/></feComponentTransfer>
      <feColorMatrix in="ranged" type="saturate" values="${o.saturate}" result="${o.haze ? "bent" : "glass"}"/>
      ${o.haze ? `${image(veil, "veil")}
      <feGaussianBlur in="bent" stdDeviation="${o.haze}" result="hazy"/>
      <feComposite in="hazy" in2="veil" operator="in" result="rimHaze"/>
      <feComposite in="rimHaze" in2="bent" operator="over" result="glass"/>` : ""}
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
