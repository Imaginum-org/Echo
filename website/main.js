// Echo website behaviour: the menu, motion, the poster wall, the app screens and copy buttons.
// Everything here is optional: the pages read fine without it.
(() => {
  const root = document.documentElement;
  root.classList.add("js");
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const still = () => calm || root.classList.contains("still");

  // ── Menu on small screens ──────────────────────────────────────────────
  const toggle = document.querySelector(".menu-toggle");
  const nav = document.getElementById("site-nav");
  if (toggle && nav) {
    const set = (open) => {
      nav.classList.toggle("open", open);
      toggle.setAttribute("aria-expanded", String(open));
    };
    toggle.addEventListener("click", () => set(!nav.classList.contains("open")));
    nav.addEventListener("click", (e) => { if (e.target.closest("a")) set(false); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && nav.classList.contains("open")) { set(false); toggle.focus(); }
    });
  }

  $$("[data-year]").forEach((el) => (el.textContent = String(new Date().getFullYear())));

  // ── Motion ─────────────────────────────────────────────────────────────
  // styles.css holds the animations. This decides when they run: scenes once, when they come into view; loops only
  // while they are on screen.
  $$("[data-words]").forEach((el) => {
    let i = 0;
    const walk = (node) => [...node.childNodes].forEach((n) => {
      if (n.nodeType !== 3) { if (n.nodeName === "S") { n.classList.add("w"); n.style.setProperty("--i", i++); } else walk(n); return; }
      n.replaceWith(...n.data.split(/(?<=\s)/).filter(Boolean).map((t) => {
        if (!t.trim()) return document.createTextNode(t);
        const s = document.createElement("span");
        s.className = "w";
        s.style.setProperty("--i", i++);
        s.textContent = t.trimEnd();
        const f = document.createDocumentFragment();
        f.append(s, t.endsWith(" ") || t.endsWith("\n") ? " " : "");
        return f;
      }));
    });
    walk(el);
  });

  if (!calm) {
    // Two running rows of platform names. The copies are for the eye only.
    $$(".names").forEach((ul) => {
      const items = [...ul.children];
      for (let k = 0; k < 3; k++) items.forEach((li) => { const c = li.cloneNode(true); c.setAttribute("aria-hidden", "true"); ul.append(c); });
      ul.classList.add("go");
    });
  }

  const scenes = new IntersectionObserver((list) => list.forEach((e) => {
    if (e.isIntersecting && (e.intersectionRatio >= 0.3 || e.intersectionRect.height > innerHeight * 0.25)) { e.target.classList.add("on"); scenes.unobserve(e.target); }
  }), { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
  $$("[data-scene]").forEach((el) => scenes.observe(el));
  const loops = new IntersectionObserver((list) => list.forEach((e) => e.target.classList.toggle("play", e.isIntersecting)), { rootMargin: "80px" });
  $$("[data-loop]").forEach((el) => loops.observe(el));

  // Story sheets stick under the header while the next one slides over them. A sheet taller than the window sticks by
  // its bottom edge instead, so all of it can be read first.
  const steps = $$(".step");
  if (steps.length) {
    const head = document.querySelector(".site-header").offsetHeight;
    const place = () => steps.forEach((s) => s.style.setProperty("--stick", `${Math.min(head, innerHeight - s.offsetHeight)}px`));
    const ro = new ResizeObserver(place);
    steps.forEach((s) => ro.observe(s));
    addEventListener("resize", place);
    place();
  }

  // The step rail in the setup guide: marks the step on screen and the ones before it.
  $$("[data-rail]").forEach((rail) => {
    const links = $$("a", rail);
    const parts = links.map((a) => document.querySelector(a.hash));
    const update = () => {
      const line = innerHeight * 0.45;
      const now = parts.findLastIndex((p) => p.getBoundingClientRect().top < line);
      links.forEach((a, i) => { a.classList.toggle("past", i < now); i === now ? a.setAttribute("aria-current", "step") : a.removeAttribute("aria-current"); });
    };
    addEventListener("scroll", () => requestAnimationFrame(update), { passive: true });
    update();
  });

  // ── The poster wall ────────────────────────────────────────────────────
  // Sets one line of text on every poster. Each line is stretched or squeezed with the font's width axis (50 to
  // 150) until it fills its poster. Sizes are written in cqw, so posters scale with the page without refitting.
  const wall = document.querySelector("[data-wall]");
  const input = document.getElementById("try-line");
  if (wall && input) {
    const LEADING = 0.8; // line height of the capitals, as a share of the font size
    const probe = document.createElement("span");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;font:900 100px Anybody;text-transform:uppercase;left:0;top:0";
    const cache = new Map();
    /** Width of `text` at 100px for the narrowest, normal and widest cut. */
    const widths = (text) => {
      let w = cache.get(text);
      if (!w) {
        probe.textContent = text;
        w = ["50%", "100%", "150%"].map((s) => { probe.style.fontStretch = s; return probe.getBoundingClientRect().width; });
        cache.set(text, w);
      }
      return w;
    };
    /** Every way to break the words into `n` lines, keeping their order. */
    const breaks = (words, n) => {
      if (n === 1) return [[words.join(" ")]];
      const out = [];
      for (let i = 1; i <= words.length - n + 1; i++) for (const rest of breaks(words.slice(i), n - 1)) out.push([words.slice(0, i).join(" "), ...rest]);
      return out;
    };
    const fitLine = (text, W, size) => {
      const [a, b, c] = widths(text).map((w) => (w * size) / 100);
      if (W < a) return { text, size: (size * W) / a, stretch: 50, fill: W / a };
      if (W > c) return { text, size, stretch: 150, fill: c / W };
      return { text, size, stretch: W < b ? 50 + (50 * (W - a)) / (b - a) : 100 + (50 * (W - b)) / (c - b), fill: 1 };
    };
    const setPoster = (sheet, words) => {
      const box = sheet.querySelector(".fit");
      const W = box.clientWidth * 0.985;
      const H = box.clientHeight;
      let best;
      for (let n = 1; n <= Math.min(words.length, 5); n++) {
        for (const lines of breaks(words, n)) {
          const set = lines.map((l) => fitLine(l, W, H / n / LEADING));
          // Prefer lines that fill the poster at full size, without extreme cuts.
          const score = set.reduce((s, l) => s + l.fill - Math.abs(l.stretch - 85) / 500, 0) / n;
          if (!best || score > best.score) best = { score, set };
        }
      }
      const unit = sheet.clientWidth / 100;
      box.replaceChildren(...best.set.map((l) => {
        const s = document.createElement("span");
        s.textContent = l.text;
        s.style.fontSize = `${(l.size / unit).toFixed(2)}cqw`;
        s.style.fontStretch = `${l.stretch.toFixed(1)}%`;
        return s;
      }));
    };
    const sheets = $$(".sheet", wall);
    const draw = () => {
      const words = (input.value.trim() || input.defaultValue).split(/\s+/).slice(0, 8);
      sheets.forEach((s) => setPoster(s, words));
    };

    // Until someone types, the box types for itself: a few shops, one line each, on all four posters.
    const lines = [["cup", "Roasted on Tuesday"], ["loaf", "Fresh bread at seven"], ["wheel", "Free bike checks Friday"], ["flower", "New plants just in"]];
    const stage = wall.closest("[data-loop]");
    let yours = false;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    /** Waits `ms`, then for as long as the wall is off screen or motion is paused. Says whether to carry on. */
    const beat = async (ms) => {
      await wait(ms);
      while (!yours && (still() || document.hidden || !stage.classList.contains("play"))) await wait(300);
      return !yours;
    };
    const paste = (thing) => sheets.forEach((s, i) => {
      const swap = () => s.querySelector("use").setAttribute("href", `#${thing}`);
      setTimeout(swap, i * 90);
      s.animate([{ clipPath: "inset(0 0 100% 0)", transform: "translateY(-14px)" }, { clipPath: "inset(0)", transform: "none" }], { duration: 480, delay: i * 90, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" });
    });
    const demo = async () => {
      for (let i = 1; await beat(3600); i++) {
        const [thing, line] = lines[i % lines.length];
        while (input.value) { input.value = input.value.slice(0, -1); if (!(await beat(16))) return; }
        for (let k = 1; k <= line.length; k++) {
          input.value = line.slice(0, k);
          if (k === 1) paste(thing);
          if (line[k - 1] !== " ") draw();
          if (!(await beat(line[k - 1] === " " ? 110 : 55))) return;
        }
      }
    };
    document.fonts.load("900 100px Anybody").then(() => {
      document.body.append(probe);
      draw();
      input.addEventListener("input", draw);
      input.addEventListener("focus", () => { if (!yours) { yours = true; input.value = input.value || input.defaultValue; draw(); input.select(); } });
      if (!calm) demo();
    }).catch(() => {});
  }

  const pause = document.querySelector(".motion");
  if (pause && !calm) {
    pause.hidden = false;
    pause.addEventListener("click", () => {
      const off = root.classList.toggle("still");
      pause.textContent = off ? "Play motion" : "Pause motion";
      if (!off) $$("[data-scene]").forEach((el) => el.classList.add("on")); // don't hide what was already read
    });
  }

  // ── The app screens ────────────────────────────────────────────────────
  $$("[role=tablist]").forEach((list) => {
    const tabs = $$("[role=tab]", list);
    const show = (tab, focus) => tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
      if (on && focus) t.focus();
    });
    tabs.forEach((t, i) => {
      t.addEventListener("click", () => show(t));
      t.addEventListener("keydown", (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (step) { e.preventDefault(); show(tabs[(i + step + tabs.length) % tabs.length], true); }
      });
    });
    show(tabs[0]);
  });

  // ── Copy buttons on code blocks ────────────────────────────────────────
  $$(".code-block").forEach((block) => {
    const pre = block.querySelector("pre");
    if (!pre || !navigator.clipboard) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "copy-btn";
    btn.textContent = "Copy";
    btn.setAttribute("aria-label", "Copy to clipboard");
    btn.addEventListener("click", async () => {
      const text = $$(".cmd", pre).map((n) => n.textContent).join("\n") || pre.textContent;
      try {
        await navigator.clipboard.writeText(text.trim());
        btn.textContent = "Copied";
        btn.classList.add("done");
        setTimeout(() => { btn.textContent = "Copy"; btn.classList.remove("done"); }, 1600);
      } catch { btn.textContent = "Select and copy"; }
    });
    block.append(btn);
  });
})();
