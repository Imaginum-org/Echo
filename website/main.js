// Echo website behaviour: menu, clocks, the departure board, the run log and copy buttons.
// Everything here is optional: the pages read fine without it.
(() => {
  const root = document.documentElement;
  root.classList.add("js");
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!(window.CSS && CSS.supports && CSS.supports("selector(:has(*))"))) root.classList.add("no-has");

  // ── Mobile menu ────────────────────────────────────────────────────────
  const toggle = document.querySelector(".menu-toggle");
  const nav = document.getElementById("site-nav");
  if (toggle && nav) {
    const set = (open) => {
      nav.classList.toggle("open", open);
      toggle.setAttribute("aria-expanded", String(open));
    };
    toggle.addEventListener("click", () => set(!nav.classList.contains("open")));
    nav.addEventListener("click", (e) => { if (e.target.closest("a")) set(false); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && nav.classList.contains("open")) { set(false); toggle.focus(); } });
  }

  // ── Clocks ─────────────────────────────────────────────────────────────
  const pad = (n) => String(n).padStart(2, "0");
  const clocks = document.querySelectorAll("[data-clock]");
  const shortClocks = document.querySelectorAll("[data-clock-short]");
  const tickClock = () => {
    const d = new Date();
    const t = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    clocks.forEach((el) => (el.textContent = `${t}:${pad(d.getSeconds())}`));
    shortClocks.forEach((el) => (el.textContent = t));
  };
  if (clocks.length || shortClocks.length) { tickClock(); setInterval(tickClock, 1000); }
  document.querySelectorAll("[data-year]").forEach((el) => (el.textContent = String(new Date().getFullYear())));

  // ── Split-flap cells ───────────────────────────────────────────────────
  const CHARS = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:";
  const NBSP = "\u00a0";

  function buildFlaps(el) {
    const n = Number(el.dataset.flap);
    const text = el.textContent.trim().toUpperCase();
    el.textContent = "";
    const sr = document.createElement("span");
    sr.className = "sr-only";
    const cells = document.createElement("span");
    cells.className = "flaps-cells";
    cells.style.display = "contents";
    cells.setAttribute("aria-hidden", "true");
    for (let i = 0; i < n; i++) {
      const c = document.createElement("span");
      c.className = "flap";
      c.textContent = NBSP;
      cells.append(c);
    }
    el.append(sr, cells);
    el._cells = [...cells.children];
    el._sr = sr;
    setFlaps(el, text, false);
  }

  function setFlaps(el, text, animate, delay = 0) {
    const n = el._cells.length;
    const right = el.classList.contains("status-flaps");
    const t = (right ? text.padStart(n) : text.padEnd(n)).slice(0, n);
    el._sr.textContent = text;
    el._cells.forEach((cell, i) => {
      const want = t[i] === " " ? NBSP : t[i];
      if (cell.textContent === want) return;
      if (!animate) { cell.textContent = want; return; }
      flipTo(cell, t[i], delay + i * 35);
    });
  }

  function flipTo(cell, target, delay) {
    const L = CHARS.length;
    let i = CHARS.indexOf(cell.textContent === NBSP ? " " : cell.textContent);
    const goal = Math.max(0, CHARS.indexOf(target));
    if (i < 0) i = 0;
    if ((goal - i + L) % L > 7) i = (goal - 7 + L) % L; // real boards spin through the drum; we show the last few
    const steps = [];
    while (i !== goal) { i = (i + 1) % L; steps.push(CHARS[i]); }
    if (!steps.length) steps.push(target);
    steps.forEach((ch, k) => {
      setTimeout(() => {
        cell.textContent = ch === " " ? NBSP : ch;
        cell.classList.remove("flip");
        void cell.offsetWidth;
        cell.classList.add("flip");
      }, delay + k * 60);
    });
  }

  // Boards wake up: every flap starts blank and flips to its value.
  const wake = (el, delay) => {
    if (reduce) return;
    const text = el._sr.textContent;
    setTimeout(() => {
      setFlaps(el, "", false);
      setFlaps(el, text, true);
    }, delay);
  };
  document.querySelectorAll(".board:not([data-board]) [data-flap]").forEach((el, i) => {
    buildFlaps(el);
    wake(el, 250 + i * 70);
  });

  // ── Departure board ────────────────────────────────────────────────────
  const board = document.querySelector("[data-board]");
  if (board) {
    const rowsEl = board.querySelector("[data-board-rows]");
    const clockEl = board.querySelector("[data-board-clock]");
    const trs = [...rowsEl.querySelectorAll("tr")];
    trs.forEach((tr) => tr.querySelectorAll("[data-flap]").forEach(buildFlaps));
    trs.forEach((tr, i) => tr.querySelectorAll("[data-flap]").forEach((el, k) => wake(el, 200 + i * 110 + k * 160)));

    const STATUS = {
      "SENT": ["st-sent", "Sent"],
      "ON TIME": ["st-ontime", "On time"],
      "IN REVIEW": ["st-review", "In review"],
      "HELD": ["st-held", "Held"],
      "SENDING": ["st-sending", "Sending"],
    };
    const toMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
    const fmt = (m) => `${pad(Math.floor((m % 1440) / 60))}:${pad(m % 60)}`;

    let rows = trs.map((tr) => ({
      t: toMin(tr.querySelector(".time .flaps")._sr.textContent),
      to: tr.querySelector(".to").textContent,
      what: tr.querySelector(".what").textContent,
      st: tr.querySelector(".status-flaps")._sr.textContent,
    }));
    let clock = toMin(clockEl.textContent);

    const pool = [
      ["Facebook Pages", "New opening hours"],
      ["Bluesky", "Meet the new grinder"],
      ["Newsletter", "This week at the roastery"],
      ["LinkedIn", "Why we weigh every shot"],
      ["Telegram", "Fresh batch: Ethiopia"],
      ["Instagram", "Latte art, take two"],
      ["Discord", "Tasting night Q&A"],
      ["YouTube Shorts", "Grind size in 40 seconds"],
      ["Mastodon", "Where our beans come from"],
      ["Threads", "Holiday hours"],
    ];
    let next = 0;
    const newRow = (after) => {
      const [to, what] = pool[next++ % pool.length];
      const r = Math.random();
      return { t: after + 30 + 15 * Math.floor(Math.random() * 7), to, what, st: r < 0.22 ? "IN REVIEW" : r < 0.3 ? "HELD" : "ON TIME" };
    };

    const render = (animate) => {
      clockEl.textContent = fmt(clock);
      rows.forEach((r, i) => {
        const tr = trs[i];
        const delay = i * 90;
        setFlaps(tr.querySelector(".time .flaps"), fmt(r.t), animate, delay);
        tr.querySelector(".to").textContent = r.to;
        tr.querySelector(".what").textContent = r.what;
        const td = tr.querySelector(".status");
        const [cls, label] = STATUS[r.st];
        td.className = `status ${cls}`;
        td.querySelector(".status-text").textContent = label;
        setFlaps(td.querySelector(".status-flaps"), r.st, animate, delay + 120);
      });
    };

    const step = () => {
      // Statuses move on: a due post starts sending, then is sent. Held posts never leave.
      let sending = false;
      rows.forEach((r) => {
        if (r.st === "SENDING") { r.st = "SENT"; return; }
        if ((r.st === "ON TIME" || r.st === "IN REVIEW") && r.t <= clock) { r.st = "SENDING"; sending = true; return; }
        if (r.st === "IN REVIEW" && Math.random() < 0.3) r.st = "ON TIME"; // you approved it
        else if (r.st === "HELD" && Math.random() < 0.15) r.st = "IN REVIEW"; // you fixed it
      });
      const done = (r) => r.st === "SENT" || (r.st === "HELD" && r.t < clock);
      if (done(rows[0]) && (done(rows[1]) || rows[1].st === "SENDING")) {
        rows = rows.slice(1).concat(newRow(rows[rows.length - 1].t));
      }
      if (!sending) {
        const due = rows.filter((r) => r.st === "ON TIME" || r.st === "IN REVIEW").map((r) => r.t);
        const target = due.length ? Math.min(...due) : clock + 20;
        clock = Math.min(target, clock + 25);
      }
      render(true);
    };

    if (!reduce) {
      let visible = true;
      let timer = 0;
      const run = () => { clearInterval(timer); if (visible && !document.hidden) timer = setInterval(step, 2800); };
      new IntersectionObserver((entries) => { visible = entries[0].isIntersecting; run(); }).observe(board);
      document.addEventListener("visibilitychange", run);
      run();
    }
  }

  // ── Run log: lines print one by one as it comes into view ───────────────
  // The lines are visible by default; the print-in is a CSS animation added just before the log scrolls in.
  const log = document.querySelector("[data-log]");
  if (log && !reduce && "IntersectionObserver" in window) {
    [...log.children].forEach((li, i) => li.style.setProperty("--i", String(i)));
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); log.classList.add("play"); }
    }, { rootMargin: "0px 0px 120px 0px" });
    io.observe(log);
  }

  // ── The line: hold the pulses still for reduced motion ──────────────────
  // At 6.2 s every pulse is part way along its wire, so the still picture
  // still shows orange going out and grey coming back.
  if (reduce) {
    const still = () => document.querySelectorAll("svg.schematic").forEach((svg) => {
      if (!svg.pauseAnimations) return;
      svg.pauseAnimations();
      if (svg.setCurrentTime) svg.setCurrentTime(6.2);
      root.classList.add("pulses-still");
    });
    still();
    window.addEventListener("load", still);
  }

  // ── Copy buttons on code blocks ────────────────────────────────────────
  document.querySelectorAll(".code-block").forEach((block) => {
    const pre = block.querySelector("pre");
    if (!pre || !navigator.clipboard) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "copy-btn";
    btn.textContent = "Copy";
    btn.setAttribute("aria-label", "Copy to clipboard");
    btn.addEventListener("click", async () => {
      const text = [...pre.querySelectorAll(".cmd")].map((n) => n.textContent).join("\n") || pre.textContent;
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
