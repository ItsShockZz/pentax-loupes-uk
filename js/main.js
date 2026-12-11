/**
 * main.js — site-wide interactions outside the cinematic video tour:
 * navigation, FAQ accordion, testimonial carousel, magnification & colour
 * selectors, photo slots, stat count-ups, the build-your-loupes
 * configurator, form validation, and analytics hook stubs.
 *
 * Analytics is intentionally NOT wired to any provider — see `track()` below.
 */

/* ---------------------------------------------------------------------- */
/* Analytics hook (stub — attach a real provider later)                    */
/* ---------------------------------------------------------------------- */

function track(eventName, detail) {
  // Structured hook point per brief: quote_nav, request_demo_nav, request_demo_hero,
  // request_demo_final, magnification_select, magnification_priority, colour_select,
  // specialist_contact, faq_open, configurator_quote, configurator_submit,
  // book_call_* (the discovery-call booking links).
  // No analytics library is installed; this only logs in development.
  if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
    console.debug("[analytics]", eventName, detail || "");
  }
  document.dispatchEvent(new CustomEvent("pentax:track", { detail: { eventName, ...detail } }));
}

/* ---------------------------------------------------------------------- */
/* Navigation                                                              */
/* ---------------------------------------------------------------------- */

/* Highlights the nav link for whichever section currently sits under the
   header. Position-checked on scroll (not IntersectionObserver) so it is
   deterministic: the current section is the last one whose top has passed
   the band 25% down the viewport. Nothing is highlighted while the tour is
   on screen (it has no nav link), so the bar stays quiet during the cold
   open, and nothing is highlighted past the last linked section either. */
function initNavSpy() {
  const links = Array.from(document.querySelectorAll(".nav__links a:not(.btn)[href^='#']"));
  const pairs = links
    .map((a) => ({ a, el: document.querySelector(a.getAttribute("href")) }))
    .filter((p) => p.el);
  if (!pairs.length) return;
  let ticking = false;
  const paint = () => {
    ticking = false;
    const band = window.innerHeight * 0.25;
    let current = null;
    for (const p of pairs) {
      const r = p.el.getBoundingClientRect();
      if (r.top <= band && r.bottom > band) current = p;
    }
    pairs.forEach((p) => {
      if (p === current) p.a.setAttribute("aria-current", "true");
      else p.a.removeAttribute("aria-current");
    });
  };
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    // rAF keeps it to one layout read per frame; fall back to a direct call
    // where rAF is throttled (background tabs) so the state never goes stale.
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(paint);
    else paint();
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  paint();
  // Exposed for the position check to be driven without a real frame.
  initNavSpy.paint = paint;
}

function initNav() {
  const nav = document.querySelector(".nav");
  const toggle = document.querySelector(".nav__toggle");
  const drawer = document.querySelector(".nav__drawer");
  if (!nav) return;

  const onScroll = () => nav.classList.toggle("nav--scrolled", window.scrollY > 8);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  if (toggle && drawer) {
    toggle.addEventListener("click", () => {
      const isOpen = drawer.classList.toggle("nav__drawer--open");
      toggle.setAttribute("aria-expanded", String(isOpen));
      document.body.classList.toggle("no-scroll", isOpen);
    });
    drawer.querySelectorAll("a").forEach((link) =>
      link.addEventListener("click", () => {
        drawer.classList.remove("nav__drawer--open");
        toggle.setAttribute("aria-expanded", "false");
        document.body.classList.remove("no-scroll");
      })
    );
  }

  document.querySelectorAll('a[href^="#"]').forEach((link) => {
    link.addEventListener("click", (e) => {
      const id = link.getAttribute("href").slice(1);
      // Placeholder links (href="#", e.g. the privacy-policy stubs) must not
      // fall through to the browser default, which jumps to the top of the
      // page — worst mid-form.
      if (!id) {
        e.preventDefault();
        return;
      }
      const target = document.getElementById(id);
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    });
  });

  document.querySelectorAll("[data-track='quote_nav']").forEach((el) =>
    el.addEventListener("click", () => track("quote_nav"))
  );
  document.querySelectorAll("[data-track='request_demo_nav']").forEach((el) =>
    el.addEventListener("click", () => track("request_demo_nav"))
  );
}

/* ---------------------------------------------------------------------- */
/* FAQ accordion — markup is authored statically in index.html (readable   */
/* and fully present with no JS); this only adds the collapse/expand       */
/* behaviour and starts every panel closed.                                */
/* ---------------------------------------------------------------------- */

function bindFaq() {
  document.querySelectorAll(".faq-item__trigger").forEach((btn) => {
    const panel = document.getElementById(btn.getAttribute("aria-controls"));
    if (!panel) return;
    panel.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", () => {
      const isOpen = btn.getAttribute("aria-expanded") === "true";
      btn.setAttribute("aria-expanded", String(!isOpen));
      panel.hidden = isOpen;
      if (!isOpen) track("faq_open", { question: btn.textContent.trim() });
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Testimonials — one at a time, portrait/quote, swipe + arrows            */
/* ---------------------------------------------------------------------- */

function initTestimonials() {
  const root = document.getElementById("testimonial-carousel");
  if (!root) return;

  let index = 0;
  const portrait = root.querySelector(".testimonial__portrait img");
  const quote = root.querySelector(".testimonial__quote");
  const name = root.querySelector(".testimonial__name");
  const role = root.querySelector(".testimonial__role");
  const prevBtn = root.querySelector(".testimonial__prev");
  const nextBtn = root.querySelector(".testimonial__next");
  const dotsWrap = root.querySelector(".testimonial__dots");

  testimonials.forEach((_, i) => {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "testimonial__dot";
    dot.setAttribute("aria-label", `Show testimonial ${i + 1} of ${testimonials.length}`);
    dot.addEventListener("click", () => render(i));
    dotsWrap.appendChild(dot);
  });

  function render(i) {
    index = (i + testimonials.length) % testimonials.length;
    const t = testimonials[index];
    portrait.src = t.image;
    portrait.alt = `Portrait of ${t.name}`;
    quote.textContent = `“${t.quote}”`;
    name.textContent = t.name;
    role.textContent = t.role;
    Array.from(dotsWrap.children).forEach((d, i2) => d.classList.toggle("is-active", i2 === index));
  }

  prevBtn.addEventListener("click", () => render(index - 1));
  nextBtn.addEventListener("click", () => render(index + 1));

  let touchStartX = null;
  root.addEventListener("touchstart", (e) => (touchStartX = e.changedTouches[0].clientX), { passive: true });
  root.addEventListener(
    "touchend",
    (e) => {
      if (touchStartX === null) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      if (Math.abs(dx) > 40) render(index + (dx < 0 ? 1 : -1));
      touchStartX = null;
    },
    { passive: true }
  );

  render(0);
}

/* ---------------------------------------------------------------------- */
/* Opening line — one of openingLines (config.js) at random per visit,     */
/* centred over the opening film; product-tour.js fades it as the film     */
/* hands over to the first headline.                                       */
/*                                                                         */
/* Built so it cannot reflow once it is on screen. The typeface is chosen  */
/* ONCE (DM Sans if it has loaded within 2.5 s, else the site face, and it */
/* never swaps afterwards), the real text is then measured and cut into    */
/* whole lines that fit, and only then does the animation start. An        */
/* earlier version let the browser wrap the text, so a slow font made it   */
/* start on 2 lines and drop to 1 mid-animation.                           */
/* Stateless: remembering the last line would store something on the       */
/* visitor's device, and cookies.html promises we do not.                  */
/* ---------------------------------------------------------------------- */

function initOpeningLine() {
  const el = document.getElementById("tour-tagline");
  if (!el || typeof openingLines === "undefined" || openingLines.length === 0) return;
  // Not shown at all without the cinematic tour (reduced motion, no JS tour).
  if (getComputedStyle(el).display === "none") return;

  const line = openingLines[Math.floor(Math.random() * openingLines.length)];
  // "Back pain? That's a thing of the past" is two sentences: the second
  // sits softer, on its own line(s). A line with no sentence break is one.
  const hit = line.match(/^(.+?[.?!])\s+(.+)$/);
  const sentences = (hit ? [hit[1], hit[2]] : [line]).map((t) => t.split(" "));

  const probe = document.createElement("span");
  probe.className = "tl-probe";
  el.append(probe);
  const widthOf = (text) => {
    probe.textContent = text;
    return probe.getBoundingClientRect().width;
  };

  // Every way of cutting n words into `lines` lines, as the index each line
  // ends at. Lines are at most ~9 words, so this stays tiny.
  function* cuts(n, lines, from = 0) {
    if (lines === 1) { yield [n]; return; }
    for (let end = from + 1; end <= n - (lines - 1); end++) {
      for (const rest of cuts(n, lines - 1, end)) yield [end, ...rest];
    }
  }

  // Fewest lines that fit, and of those the most even split.
  function plan(words, maxW) {
    const space = widthOf("a a") - widthOf("aa");
    const w = words.map(widthOf);
    const span = (i, j) => w.slice(i, j).reduce((x, y) => x + y, 0) + space * (j - i - 1);
    for (let lines = 1; lines <= words.length; lines++) {
      let best = null;
      for (const c of cuts(words.length, lines)) {
        let start = 0;
        const widths = c.map((end) => { const x = span(start, end); start = end; return x; });
        const widest = Math.max(...widths);
        if (widest > maxW + 0.5) continue;
        const ragged = widths.reduce((acc, x) => acc + (widest - x) ** 2, 0);
        if (!best || widest < best.widest - 0.01 || (Math.abs(widest - best.widest) < 0.01 && ragged < best.ragged)) best = { c, widest, ragged };
      }
      if (best) return best.c;
    }
    return [words.length];
  }

  function layout() {
    el.style.fontSize = "";
    const maxW = el.clientWidth;
    if (!maxW) return;
    // A single word wider than the box (a very narrow phone): shrink to fit.
    const widest = Math.max(...sentences.flat().map(widthOf));
    if (widest > maxW) el.style.fontSize = `${(parseFloat(getComputedStyle(el).fontSize) * maxW) / widest}px`;

    let index = 0;
    const nodes = [];
    sentences.forEach((words, s) => {
      let start = 0;
      plan(words, maxW).forEach((end) => {
        const lineEl = document.createElement("span");
        lineEl.className = s ? "tl-line tl-line--soft" : "tl-line";
        words.slice(start, end).forEach((word, n) => {
          if (n) lineEl.append(" ");
          const wordEl = document.createElement("span");
          wordEl.className = "tl-word";
          wordEl.style.setProperty("--i", String(index++));
          wordEl.textContent = word;
          lineEl.append(wordEl);
        });
        nodes.push(lineEl, " "); // the space keeps the sentence readable to assistive tech
        start = end;
      });
    });
    el.replaceChildren(...nodes, probe);
  }

  const faceLoaded = document.fonts && document.fonts.load
    ? document.fonts.load('600 40px "DM Sans"').then(() => document.fonts.check('600 40px "DM Sans"'), () => false)
    : Promise.resolve(false);
  Promise.race([faceLoaded, new Promise((resolve) => setTimeout(() => resolve(false), 2500))]).then((loaded) => {
    // Chosen here and never again: if DM Sans turns up after this, the
    // element does not name it, so the browser has nothing to swap.
    if (loaded) el.classList.add("is-dm");
    layout();
    // Two frames on, so the blurred starting state has painted first.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.classList.add("is-in");
      setTimeout(() => el.classList.add("is-settled"), 2600);
    }));
    // Re-cut on a real width change (rotating a phone), never on height
    // alone: the address bar sliding away changes the height constantly.
    let lastW = el.clientWidth;
    let queued = false;
    window.addEventListener("resize", () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        if (el.clientWidth !== lastW) { lastW = el.clientWidth; layout(); }
      });
    }, { passive: true });
  });
}

/* ---------------------------------------------------------------------- */
/* Passport card fan — opens as the card scrolls into view. Sets --fan     */
/* (0 = a neat deck, 1 = fully fanned) on .passport-visual from the        */
/* scroll position; the CSS turns that into the card rotations. It used    */
/* to open on :hover, which on a phone meant it only opened when tapped.  */
/* ---------------------------------------------------------------------- */

function initPassportFan() {
  const visual = document.querySelector(".passport-visual");
  if (!visual) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    visual.style.setProperty("--fan", "1");
    return;
  }
  let queued = false;
  const update = () => {
    queued = false;
    const top = visual.getBoundingClientRect().top;
    const vh = window.innerHeight;
    // 0 as the card's top edge reaches the bottom of the screen; 1 once 70%
    // of a screen has scrolled past it, which is when all of it is in view.
    const progress = Math.min(1, Math.max(0, (vh - top) / (vh * 0.7)));
    visual.style.setProperty("--fan", progress.toFixed(3));
  };
  const onScroll = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  };
  // Only listen while the card is within a screen of the viewport: the page
  // is long, and the rest of the time there is nothing to update.
  let listening = false;
  new IntersectionObserver(
    ([entry]) => {
      if (entry.isIntersecting && !listening) {
        listening = true;
        window.addEventListener("scroll", onScroll, { passive: true });
        window.addEventListener("resize", onScroll, { passive: true });
        update();
      } else if (!entry.isIntersecting && listening) {
        listening = false;
        window.removeEventListener("scroll", onScroll);
        window.removeEventListener("resize", onScroll);
        update(); // settle at 0 or 1 on the way out, so it is right when it comes back
      }
    },
    { rootMargin: "100% 0px" }
  ).observe(visual);
  update();
}

/* ---------------------------------------------------------------------- */
/* Photo slots — placeholders that swap themselves for real photos the     */
/* moment the referenced file exists. The <img> inside each slot starts    */
/* `hidden`; if its src actually loads, the slot flips to the photo. A     */
/* missing file (404) just leaves the styled placeholder in place, so the  */
/* client can drop images in under the documented filenames with no code   */
/* changes.                                                                */
/* ---------------------------------------------------------------------- */

function initPhotoSlots() {
  const slots = Array.from(document.querySelectorAll("[data-photo-slot]"));
  if (!slots.length) return;

  const wire = (slot) => {
    const img = slot.querySelector("img");
    if (!img || !img.getAttribute("src") || img.dataset.slotWired) return;
    img.dataset.slotWired = "1";
    // `loading="lazy"` cannot be used here: the image starts `hidden`, so it
    // has no box and the browser would defer the fetch forever, leaving the
    // slot stuck on its placeholder. Instead the SLOT is observed (it always
    // has a box) and the image is fetched when the slot nears the viewport.
    img.loading = "eager";
    const show = () => {
      img.hidden = false;
      slot.classList.add("has-photo");
    };
    if (img.complete && img.naturalWidth > 0) show();
    else img.addEventListener("load", show, { once: true });
  };

  if (!("IntersectionObserver" in window)) {
    slots.forEach(wire);
    return;
  }
  // Two and a half viewports of lead-in: photos are small next to the
  // video, so they get the head start, and a quick flick down the page no
  // longer outruns them.
  const io = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        obs.unobserve(e.target);
        wire(e.target);
      });
    },
    { rootMargin: "250% 0px" }
  );
  slots.forEach((slot) => io.observe(slot));
}

/* ---------------------------------------------------------------------- */
/* Magnification selector — shared by the tour chapter and the lower page. */
/* Updates the displayed number/FOV/guidance from real spec data           */
/* (js/config.js) and swaps the sample-view image in #magnification.       */
/* Sample files: images/mag-samples/mag-2-5.jpg … mag-5-0.jpg — until they */
/* exist, the styled placeholder shows the selected magnification.         */
/* ---------------------------------------------------------------------- */

/* Rack-zoom sample viewer: picking a magnification never jumps straight to
   that photo - it animates THROUGH the magnifications in between (2.5x to
   5.0x racks 3.0, 3.5 and 4.0 on the way), each step scaling the current
   photo into the next so the whole move reads as one continuous zoom pull.
   Each viewer ([data-mag-sample]) holds two stacked <img> layers that swap
   roles per step; the Web Animations API drives the per-step motion. */

const MAG_STEPS = [2.5, 3.0, 3.5, 4.0, 5.0];
let magShownValue = 2.5; // what the viewers currently display
let magAnimGen = 0; // bumped per request so an interrupted rack aborts

function magSampleSrc(value) {
  return `images/mag-samples/mag-${value.toFixed(1).replace(".", "-")}.jpg`;
}

/* Sample stills are deliberately static — no zoom, no crossfade, no rack
   animation (removed on client direction). Scrolling through the tour's
   magnification chapter switches the overlay still (one photo per level),
   and the buttons swap them instantly. */

/* Two independent magnification displays live on the page: the tour's
   (overlay + chapter copy, driven by scroll) and the lower "Magnification
   range" section (driven only by its own buttons). Every updater takes a
   `root` so the tour's scroll-scrub never drags the lower section along —
   without this the visitor arrived at the lower section already on 5.0x. */
function magRootFor(el) {
  return (el && (el.closest(".tour") || el.closest("section"))) || document;
}

function setMagStills(value, root = document) {
  const mag = magnifications.find((m) => m.value === value);
  if (!mag) return;
  const src = magSampleSrc(value);
  root.querySelectorAll(".mag-overlay__img, .mag-sample img[data-mag-layer]").forEach((img) => {
    if (img.getAttribute("src") !== src) img.src = src;
    if (!img.closest(".mag-overlay")) img.alt = `Sample view at ${mag.label} magnification`;
  });
}

function updateMagText(value, root = document) {
  const mag = magnifications.find((m) => m.value === value);
  if (!mag) return;
  root.querySelectorAll("[data-magnification-selector]").forEach((group) => {
    group.querySelectorAll("[data-magnification]").forEach((b) =>
      b.setAttribute("aria-pressed", String(parseFloat(b.dataset.magnification) === value))
    );
    const valueEl = group.querySelector("[data-mag-value]");
    const fovEl = group.querySelector("[data-mag-fov]");
    const guidanceEl = group.querySelector("[data-mag-guidance]");
    if (valueEl) valueEl.textContent = mag.label;
    if (fovEl) fovEl.textContent = `${mag.fov} mm field of view`;
    if (guidanceEl) guidanceEl.textContent = mag.guidance;
  });
}

function initMagScrollStills() {
  // All five are preloaded so scroll-switching never flashes a loading
  // frame, but only once the visitor is heading for the magnification
  // content: eagerly they put about a megabyte of photos on the critical
  // path for a section many visitors never reach.
  let preloaded = false;
  const preload = () => {
    if (preloaded) return;
    preloaded = true;
    MAG_STEPS.forEach((v) => { const im = new Image(); im.src = magSampleSrc(v); });
  };
  const anchors = [document.querySelector("#magnification"), document.querySelector("[data-chapter='magnification']")].filter(Boolean);
  if ("IntersectionObserver" in window && anchors.length) {
    const io = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && preload(),
      { rootMargin: "200% 0px" }
    );
    anchors.forEach((a) => io.observe(a));
  } else {
    setTimeout(preload, 3000);
  }
  let lastValue = null;
  const tourRoot = magRootFor(document.querySelector("[data-chapter='magnification']"));
  document.addEventListener("pentax:magscroll", (e) => {
    const local = Math.min(0.9999, Math.max(0, e.detail.local));
    const value = MAG_STEPS[Math.round(local * (MAG_STEPS.length - 1))];
    if (value === lastValue) return;
    lastValue = value;
    // Tour only: the lower section keeps its own selection.
    setMagStills(value, tourRoot);
    updateMagText(value, tourRoot);
  });
}

function applyMagnificationDisplay(value, root = document) {
  const mag = magnifications.find((m) => m.value === value);
  if (!mag) return;
  root.querySelectorAll("[data-magnification-selector]").forEach((group) => {
    const buttons = group.querySelectorAll("[data-magnification]");
    const valueEl = group.querySelector("[data-mag-value]");
    const fovEl = group.querySelector("[data-mag-fov]");
    const guidanceEl = group.querySelector("[data-mag-guidance]");
    buttons.forEach((b) => b.setAttribute("aria-pressed", String(parseFloat(b.dataset.magnification) === value)));
    if (valueEl) valueEl.textContent = mag.label;
    if (fovEl) fovEl.textContent = `${mag.fov} mm field of view`;
    if (guidanceEl) guidanceEl.textContent = mag.guidance;
  });
  setMagStills(value, root);
}

function initMagnificationSelectors(tour) {
  document.querySelectorAll("[data-magnification]").forEach((btn) => {
    const inTour = Boolean(btn.closest("[data-chapter='magnification']"));
    btn.addEventListener("click", () => {
      const value = parseFloat(btn.dataset.magnification);
      if (!magnifications.some((m) => m.value === value)) return;
      // Capped below 1.0: a full-scale target lands exactly on the chapter
      // boundary and tips into the next scene (the 5.0x still shows from
      // local 0.875, so 0.95 sits safely inside its band).
      const levelLocal = Math.min(0.95, MAG_STEPS.indexOf(value) / (MAG_STEPS.length - 1));
      const root = magRootFor(btn);
      if (inTour && tour && tour.scrollToChapterLocal("magnification", levelLocal)) {
        // The smooth scroll steps the stills itself (see initMagScrollStills);
        // just reflect the choice in the copy immediately.
        updateMagText(value, root);
      } else {
        applyMagnificationDisplay(value, root);
      }
      track("magnification_select", { value });
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Priority slider — "What's more important for you?"                     */
/* Field of view on the left, magnification on the right. The 0–100 track  */
/* splits into five equal bands, one per level in MAG_STEPS; moving the    */
/* thumb recommends that level and pushes it through the section's own     */
/* readout, buttons and sample view. The buttons don't drag the thumb      */
/* back: the slider says what we'd suggest, the readout shows what the     */
/* visitor is currently looking at. The thumb starts centred but nothing   */
/* is recommended until it moves, so the section keeps its 2.5× default.   */
/* ---------------------------------------------------------------------- */

const PRIORITY_LEADS = [
  "Field of view first.",
  "Leaning towards field of view.",
  "A balance of both.",
  "Leaning towards magnification.",
  "Magnification first.",
];

function initMagPrioritySlider() {
  document.querySelectorAll("[data-mag-priority]").forEach((box) => {
    const range = box.querySelector("input[type='range']");
    const result = box.querySelector("[data-mag-priority-result]");
    const ticks = Array.from(box.querySelectorAll(".mag-priority__ticks li"));
    if (!range) return;
    const root = magRootFor(box);
    const bandFor = () =>
      Math.min(MAG_STEPS.length - 1, Math.floor((Number(range.value) / 100) * MAG_STEPS.length));

    let shown = null;
    const render = () => {
      const idx = bandFor();
      const mag = magnifications.find((m) => m.value === MAG_STEPS[idx]);
      if (!mag) return;
      range.setAttribute("aria-valuetext", `${PRIORITY_LEADS[idx]} We recommend ${mag.label}.`);
      ticks.forEach((li, i) => li.classList.toggle("is-active", i === idx));
      if (result) {
        const strong = document.createElement("strong");
        strong.textContent = mag.label;
        result.replaceChildren(`${PRIORITY_LEADS[idx]} We recommend `, strong, ".");
      }
      if (mag.value !== shown) {
        shown = mag.value;
        applyMagnificationDisplay(mag.value, root);
      }
    };

    range.setAttribute("aria-valuetext", "Not set. Slide to get a recommendation.");
    range.addEventListener("input", render);
    range.addEventListener("change", () => track("magnification_priority", { value: MAG_STEPS[bandFor()] }));
  });
}

/* ---------------------------------------------------------------------- */
/* Colour selector — every swatch now has a matching real shot in the      */
/* footage (verified frame by frame against the video): the tour's colour  */
/* chapter (34.0–41.0s) is a continuous colourway run, so pressing a       */
/* swatch scrolls the tour to that colour's own moment and the video       */
/* actually shows the frame just picked. The one-shot `is-pop` class       */
/* drives the click flare animation in main.css.                           */
/* ---------------------------------------------------------------------- */

// Blue is the film's closing shot, so it runs to the final frame rather
// than stopping at 40.5 with half a second of zoom still to play. The
// tour clamps display to videoEnd - 1/24 (40.958), so 40.95 is the last
// frame it will actually render.
const COLOUR_VIDEO_MOMENTS = { silvergold: 38.1, blue: 40.95, black: 39.2, red: 36.9 };

function initColourSelectors(tour) {
  const groups = document.querySelectorAll("[data-colour-selector]");
  groups.forEach((group) => {
    const buttons = group.querySelectorAll("[data-colour]");

    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.colour;
        const colour = colours.find((c) => c.id === id);
        if (!colour) return;
        buttons.forEach((b) => {
          const selected = b === btn;
          b.classList.toggle("is-selected", selected);
          b.setAttribute("aria-pressed", String(selected));
          b.classList.remove("is-pop");
        });
        // Pop flare on click — skipped under reduced motion (the CSS
        // disables the animation there, so animationend would never fire
        // and these once-listeners would pile up).
        if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          void btn.offsetWidth; // restart the animation even on repeated clicks
          btn.classList.add("is-pop");
          btn.addEventListener("animationend", () => btn.classList.remove("is-pop"), { once: true });
        }

        track("colour_select", { colour: colour.id });

        const moment = COLOUR_VIDEO_MOMENTS[id];
        if (tour && moment != null) tour.scrollToMoment("colour", moment);
      });
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Scroll reveals — subtle, one-shot fade-up shared across sections.       */
/* ---------------------------------------------------------------------- */

function initScrollReveals() {
  const targets = document.querySelectorAll(".why-row, .trust__stat, .discipline-card, .steps__item, .benefit, .benefit-feature, .passport-visual");
  if (!targets.length) return;

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    targets.forEach((el) => el.classList.add("is-visible"));
    return;
  }

  const io = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          obs.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.2 }
  );
  targets.forEach((el) => io.observe(el));
}

/* ---------------------------------------------------------------------- */
/* Stat count-ups — numbers in the spec band count up from zero when the   */
/* band scrolls into view. Static under reduced motion (and without JS     */
/* the markup already contains the final numbers).                         */
/* ---------------------------------------------------------------------- */

function initCountUps() {
  const els = Array.from(document.querySelectorAll("[data-countup]"));
  // Anchored to the row of numbers, not the whole band: measured from the
  // section the count finished while the heading was still filling the
  // screen, so by the time the figures were actually readable they had
  // already landed and looked static.
  const anchor = els.length && (els[0].closest(".trust__stats") || els[0].closest("section"));
  if (!els.length || !anchor) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  // Scroll-DRIVEN, not time-driven: the numbers climb with your scroll as
  // the band comes up the screen and wind back down if you scroll away.
  // (The old version ran on a 1.1s timer that had already finished by the
  // time the band was fully in view, so it looked static.)
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const specs = els.map((el) => ({
    el,
    target: parseFloat(el.dataset.countup),
    decimals: parseInt(el.dataset.decimals || "0", 10),
    last: null,
  }));

  const render = () => {
    const rect = anchor.getBoundingClientRect();
    const vh = window.innerHeight;
    // 0 when the numbers touch the bottom of the viewport, 1 exactly when
    // they reach the middle of it, so the climb is finished by the time the
    // band is centred and being read rather than still creeping up.
    const p = Math.min(1, Math.max(0, (vh - rect.top) / (vh * 0.5)));
    const eased = easeOut(p);
    specs.forEach((s) => {
      const text = (s.target * eased).toFixed(s.decimals);
      if (text !== s.last) {
        s.el.textContent = text;
        s.last = text;
      }
    });
  };
  // Bound directly to scroll (not rAF-queued): the work is four text
  // writes behind a change check, and a direct binding keeps counting
  // even when animation frames are throttled.
  window.addEventListener("scroll", render, { passive: true });
  window.addEventListener("resize", render, { passive: true });
  render();
}

/* ---------------------------------------------------------------------- */
/* Ambient clips — muted loops that only play while on screen. Static      */
/* poster under reduced motion.                                            */
/* ---------------------------------------------------------------------- */

function initAmbientVideos() {
  const vids = document.querySelectorAll("video[data-ambient]");
  if (!vids.length) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // The zoom-in/zoom-out is baked into each file (forward + reversed
  // frames), so a native `loop` plays it seamlessly — an earlier version
  // reverse-seeked at 24fps in JS, and with several clips on screen at
  // once that decode storm visibly janked the whole page.
  const attach = (v) => {
    if (!v.getAttribute("src") && v.dataset.src) v.setAttribute("src", v.dataset.src);
  };
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        const v = entry.target;
        if (entry.isIntersecting && !reduced) {
          attach(v);
          v.play().catch(() => {});
        } else v.pause();
      });
    },
    { threshold: 0.15 }
  );
  // A clip that has played keeps its decoder and a buffered copy until the
  // page closes, and there are nine of them. A phone holding that many runs
  // short of memory and starts to stutter and leave images blank, so a clip
  // more than two screens away is released (poster stays) and given its
  // file back when it comes near again. Nothing is fetched on re-attaching:
  // the clips are preload="none" and only load when they play.
  const keep = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        const v = entry.target;
        if (entry.isIntersecting) attach(v);
        else if (v.getAttribute("src")) {
          v.pause();
          v.removeAttribute("src");
          v.load();
        }
      });
    },
    { rootMargin: "200% 0px" }
  );
  // The poster lives in data-poster until the clip is near: a <video>
  // poster is fetched on first paint even when preload="none", which put
  // roughly a megabyte of below-the-fold stills on the critical path.
  const posterIo = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        obs.unobserve(e.target);
        const p = e.target.dataset.poster;
        if (p && !e.target.getAttribute("poster")) e.target.setAttribute("poster", p);
      });
    },
    { rootMargin: "200% 0px" }
  );
  vids.forEach((v) => {
    v.loop = true;
    v.dataset.src = v.getAttribute("src") || "";
    keep.observe(v);
    io.observe(v);
    if (v.dataset.poster) posterIo.observe(v);
  });
}


/* ---------------------------------------------------------------------- */
/* Enquiry submission — both forms POST to /api/lead (a Vercel Function,   */
/* see api/lead.js), which re-validates every field, stores the enquiry    */
/* with the passport activity (/manage), forwards it to the CRM and emails */
/* the UK team. The client-side checks below remain UX only.               */
/* ---------------------------------------------------------------------- */

function leadRequestKey() {
  if (window.crypto && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

/**
 * Which version of the consent statement is printed beside this form's submit
 * button (the paragraph marked data-consent in index.html), or "" when there
 * is none. Sending the version, rather than a yes, ties what is recorded to
 * what was on the page: the server keeps its own copy of the words for each
 * version (api/_lib/passport/leads.js), so a form without the statement can never
 * claim the agreement.
 */
function consentShown(scope) {
  const note = scope.querySelector("[data-consent]");
  return note ? note.getAttribute("data-consent") || "" : "";
}

async function submitLead(payload) {
  const fallback = `Please try again, or email ${siteConfig.contactEmail}.`;
  let res;
  try {
    res = await fetch("api/lead", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
      credentials: "same-origin",
    });
  } catch {
    throw new Error(`We couldn't reach the server. Check your connection and ${fallback}`);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (res.status === 503) throw new Error(`We couldn't send your enquiry just now. ${fallback}`);
  if (!res.ok) throw new Error((data && data.error) || `Something went wrong (${res.status}). ${fallback}`);
  return data || {};
}

/* ---------------------------------------------------------------------- */
/* Shared field validators (used by both forms)                            */
/* ---------------------------------------------------------------------- */

const FIELD_RULES = {
  name: (v) => v.trim().length > 1 || "Please enter your full name.",
  email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || "Please enter a valid email address.",
  phone: (v) => (v.trim().replace(/[\s()-]/g, "").match(/^\+?\d{7,15}$/) && true) || "Please enter a valid phone number.",
};

/* ---------------------------------------------------------------------- */
/* Configurator — "build your loupes" flow ending in a quote request.      */
/*                                                                          */
/* No prices appear anywhere (contractual — quotes come from a specialist).*/
/* Consent is by clear statement at the point of submission (see the       */
/* consent-note under the submit button) rather than a checkbox: the       */
/* submission is the user's own enquiry, so contacting them about it       */
/* doesn't rely on marketing-consent checkboxes. Any future marketing      */
/* emails beyond the enquiry itself need their own opt-in.                 */
/*                                                                          */
/* NOTE: like the demo form, this is NOT wired to a backend/CRM yet — the  */
/* submit handler simulates success so UX can be reviewed end to end.      */
/* Replace the setTimeout with a real fetch/POST before launch, and re-run */
/* every validation server-side (see SECURITY.md).                         */
/* ---------------------------------------------------------------------- */

function initConfigurator() {
  const root = document.getElementById("cfg");
  if (!root) return null;

  const STEPS = ["colour", "magnification", "lenses", "light", "use"];
  const state = { colour: "", magnification: "", lenses: "", light: "", use: "" };

  const summaryEl = (key) => root.querySelector(`[data-cfg-summary="${key}"]`);
  const stepEl = (key) => root.querySelector(`[data-cfg-step="${key}"]`);
  const errorEl = (key) => root.querySelector(`[data-cfg-error="${key}"]`);

  // Per-step preview images. Values without a picture (Advise me, No
  // light, Not sure) hide the preview. Magnification reuses the real
  // sample-view photos; the rest are photo slots waiting on client images.
  const PREVIEWS = {
    colour: (v) => ({ src: `images/previews/colour-${v.toLowerCase()}.jpg?v=4`, label: v }),
    magnification: (v) =>
      /^\d/.test(v)
        ? { src: `images/mag-samples/mag-${v.replace("×", "").replace(".", "-")}.jpg`, label: `${v} sample view` }
        : null,
    lenses: (v) =>
      v === "Yes"
        ? { src: "images/previews/lenses-yes.jpg", label: "With protective lenses" }
        : v === "No"
          ? { src: "images/previews/lenses-no.jpg", label: "Without protective lenses" }
          : null,
    // No photograph for the light while the product is still in development
    // (client direction, 2026-09-20). Returning null leaves the preview
    // hidden rather than showing a "photo coming soon" placeholder; restore
    // the two entries below when there is something to show.
    light: () => null,
  };

  function updateStepPreview(key, value) {
    const fig = root.querySelector(`[data-cfg-preview="${key}"]`);
    if (!fig) return;
    const spec = PREVIEWS[key] && value ? PREVIEWS[key](value) : null;
    if (!spec) {
      fig.hidden = true;
      return;
    }
    fig.hidden = false;
    const img = fig.querySelector("img");
    const label = fig.querySelector("[data-cfg-preview-label]");
    if (label) label.textContent = spec.label;
    fig.classList.remove("has-photo");
    img.hidden = true;
    img.onload = () => {
      img.hidden = false;
      fig.classList.add("has-photo");
    };
    img.onerror = () => {
      img.hidden = true;
      fig.classList.remove("has-photo");
    };
    img.src = spec.src;
    img.alt = spec.label;
    if (img.complete && img.naturalWidth > 0) {
      img.hidden = false;
      fig.classList.add("has-photo");
    }
  }

  const progressEl = root.querySelector("[data-cfg-progress]");
  const compactEl = root.querySelector("[data-cfg-summary-compact]");

  // Progress count, plus the one-line recap the floating bar shows on
  // narrow screens in place of the five-column list.
  function refreshSummaryMeta() {
    const chosen = STEPS.filter((k) => state[k]);
    if (progressEl) progressEl.textContent = `${chosen.length} of ${STEPS.length} chosen`;
    if (compactEl) {
      compactEl.textContent = chosen.length
        ? chosen.map((k) => (k === "lenses" ? `Lenses: ${state[k]}` : state[k])).join("  ·  ")
        : "Nothing chosen yet";
    }
  }

  function setValue(key, value) {
    state[key] = value;
    const dd = summaryEl(key);
    if (dd) {
      dd.textContent = value || "—";
      dd.classList.toggle("is-set", Boolean(value));
    }
    refreshSummaryMeta();
    const step = stepEl(key);
    if (step) step.classList.remove("cfg__step--invalid");
    const err = errorEl(key);
    if (err) err.hidden = true;
    updateStepPreview(key, value);
  }

  // Option buttons (colour cards + chips)
  root.querySelectorAll("[data-cfg-option]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.cfgOption;
      root.querySelectorAll(`[data-cfg-option="${key}"]`).forEach((b) =>
        b.setAttribute("aria-pressed", String(b === btn))
      );
      setValue(key, btn.dataset.value);
    });
  });

  // Use dropdown
  const useSelect = root.querySelector("[data-cfg-select='use']");
  if (useSelect) useSelect.addEventListener("change", () => setValue("use", useSelect.value));

  const contactStep = document.getElementById("cfg-contact");
  const quoteBtn = document.getElementById("cfg-quote-btn");
  const submitBtn = document.getElementById("cfg-submit");
  const statusEl = document.getElementById("cfg-status");

  // The live summary is a bar fixed to the bottom-centre of the viewport
  // (see .cfg__summary). It slides in once the configurator has properly
  // arrived — its top inside the upper 70% of the viewport — and slides out
  // when the section has scrolled fully past, so the hero, tour and the rest
  // of the page stay clear of it.
  const summaryBar = root.querySelector(".cfg__summary");
  const section = root.closest("section") || root;
  if (summaryBar) {
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(
        ([entry]) => summaryBar.classList.toggle("is-visible", entry.isIntersecting),
        { rootMargin: "0px 0px -30% 0px", threshold: 0 }
      ).observe(section);
    } else {
      summaryBar.classList.add("is-visible");
    }

    // The bar floats above the fold while there is still configurator below
    // it, then parks on the section's bottom edge and leaves with it. Without
    // this it carried on hovering over the passport section underneath, which
    // read as a stuck overlay rather than part of the configurator.
    let ticking = false;
    const dock = () => {
      ticking = false;
      const bottom = section.getBoundingClientRect().bottom;
      const overshoot = Math.max(0, Math.round(window.innerHeight - bottom));
      summaryBar.style.setProperty("--bar-dock", `${overshoot}px`);
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(dock);
      else dock();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    dock();
  }

  function validateSteps() {
    let firstInvalid = null;
    STEPS.forEach((key) => {
      const ok = Boolean(state[key]);
      const step = stepEl(key);
      const err = errorEl(key);
      if (step) step.classList.toggle("cfg__step--invalid", !ok);
      if (err) err.hidden = ok;
      if (!ok && !firstInvalid) firstInvalid = step;
    });
    return firstInvalid;
  }

  if (quoteBtn) {
    quoteBtn.addEventListener("click", () => {
      const firstInvalid = validateSteps();
      if (firstInvalid) {
        firstInvalid.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      track("configurator_quote", { ...state });
      contactStep.hidden = false;
      contactStep.scrollIntoView({ behavior: "smooth", block: "center" });
      const nameInput = document.getElementById("cfgName");
      if (nameInput) window.setTimeout(() => nameInput.focus({ preventScroll: true }), 450);
    });
  }

  function showFieldError(id, message) {
    const err = root.querySelector(`[data-error-for="${id}"]`);
    const input = document.getElementById(id);
    if (err) err.textContent = message || "";
    if (input) input.setAttribute("aria-invalid", message ? "true" : "false");
  }

  function validateContact() {
    const checks = [
      ["cfgName", FIELD_RULES.name],
      ["cfgEmail", FIELD_RULES.email],
      ["cfgPhone", FIELD_RULES.phone],
    ];
    let ok = true;
    checks.forEach(([id, rule]) => {
      const result = rule(document.getElementById(id).value);
      showFieldError(id, result === true ? "" : result);
      if (result !== true) ok = false;
    });
    return ok;
  }

  if (submitBtn) {
    submitBtn.addEventListener("click", () => {
      // A step can be un-answered after the contact reveal (the Use dropdown
      // can go back to "Select…") — surface that instead of failing silently.
      const invalidStep = validateSteps();
      if (invalidStep) {
        statusEl.textContent = "One of your choices above needs completing first.";
        statusEl.className = "form-status form-status--error";
        invalidStep.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      if (!validateContact()) {
        statusEl.textContent = "Please check the highlighted fields and try again.";
        statusEl.className = "form-status form-status--error";
        const firstBad = root.querySelector("[aria-invalid='true']");
        if (firstBad) firstBad.focus();
        return;
      }

      statusEl.textContent = "";
      const submitLabel = Array.from(submitBtn.childNodes).map((node) => node.cloneNode(true));
      submitBtn.disabled = true;
      submitBtn.textContent = "Sending…";

      const name = document.getElementById("cfgName").value.trim();
      const firstName = name.split(/\s+/)[0] || "";

      // Real submission: /api/lead stores the quote request, forwards it to
      // the CRM and emails the UK team. Every check above is repeated
      // server-side (api/_lib/passport/leads.js).
      const honeypot = document.getElementById("cfgWebsite");
      const payload = {
        kind: "quote",
        requestKey: leadRequestKey(),
        consent: consentShown(root),
        website: honeypot ? honeypot.value : "",
        name,
        email: document.getElementById("cfgEmail").value.trim(),
        phone: document.getElementById("cfgPhone").value.trim(),
        practice: (document.getElementById("cfgPractice") || { value: "" }).value.trim(),
        postcode: (document.getElementById("cfgPostcode") || { value: "" }).value.trim(),
        configuration: { ...state },
      };
      submitLead(payload)
        .then(() => {
          track("configurator_submit", { ...state });
          const success = document.getElementById("cfg-success");
          const msg = document.getElementById("cfg-success-msg");
          const recap = document.getElementById("cfg-success-recap");
          root.querySelector(".cfg__steps").hidden = true;
          root.querySelector(".cfg__summary").hidden = true;
          if (msg) {
            msg.textContent = `${firstName ? `Thanks, ${firstName}. ` : "Thanks. "}A PENTAX Loupes specialist will be in touch within 24 hours with your personalised quote.`;
          }
          if (recap) {
            recap.textContent = [state.colour, state.magnification, `Protective lenses: ${state.lenses}`, state.light, state.use].join("  ·  ");
          }
          success.hidden = false;
          success.scrollIntoView({ behavior: "smooth", block: "center" });
        })
        .catch((err) => {
          statusEl.textContent = err.message;
          statusEl.className = "form-status form-status--error";
          submitBtn.disabled = false;
          submitBtn.replaceChildren(...submitLabel);
        });
    });
  }

  return {
    setUse(value) {
      if (useSelect && Array.from(useSelect.options).some((o) => o.value === value || o.text === value)) {
        useSelect.value = value;
        setValue("use", value);
      }
    },
  };
}

/* Discipline cards pre-select the matching use in the configurator. */
function initDisciplineCards(configurator) {
  document.querySelectorAll("[data-configure-use]").forEach((card) => {
    card.addEventListener("click", () => {
      if (configurator) configurator.setUse(card.dataset.configureUse);
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Request-a-demonstration form — frontend validation only.                */
/* NOTE: not wired to any backend/CRM — see completion report.             */
/*                                                                          */
/* SECURITY: this validation exists for UX (catch obvious mistakes before  */
/* a round trip), not as a security boundary. Client-side validation is    */
/* always bypassable (devtools, curl, a modified request). The moment a    */
/* real backend exists, every one of these checks must be re-run           */
/* server-side before anything touches a database, CRM, or outbound email  */
/* — see SECURITY.md and TODO.md.                                          */
/*                                                                          */
/* Consent works the same way as the configurator: a clear statement under */
/* the submit button, not a checkbox — see the note in initConfigurator(). */
/* ---------------------------------------------------------------------- */

function initDemoForm() {
  const form = document.getElementById("demo-form");
  if (!form) return;

  const submitBtn = form.querySelector("[type='submit']");
  const statusEl = document.getElementById("demo-form-status");

  const validators = {
    fullName: FIELD_RULES.name,
    email: FIELD_RULES.email,
    phone: FIELD_RULES.phone,
    practice: (v) => v.trim().length > 1 || "Please enter your practice or company name.",
    profession: (v) => v.trim().length > 0 || "Please select your profession.",
    postcode: (v) => v.trim().length > 2 || "Please enter your postcode.",
  };

  function showFieldError(field, message) {
    const errorEl = form.querySelector(`[data-error-for="${field}"]`);
    const inputEl = form.elements[field];
    if (errorEl) errorEl.textContent = message || "";
    if (inputEl) inputEl.setAttribute("aria-invalid", message ? "true" : "false");
  }

  function validateField(field) {
    const el = form.elements[field];
    if (!el || !validators[field]) return true;
    const result = validators[field](el.value);
    showFieldError(field, result === true ? "" : result);
    return result === true;
  }

  Object.keys(validators).forEach((field) => {
    const el = form.elements[field];
    if (el) el.addEventListener("blur", () => validateField(field));
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const allValid = Object.keys(validators).every((field) => validateField(field));

    if (!allValid) {
      statusEl.textContent = "Please check the highlighted fields and try again.";
      statusEl.className = "form-status form-status--error";
      const firstInvalid = form.querySelector("[aria-invalid='true']");
      if (firstInvalid) firstInvalid.focus();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Sending…";

    // Real submission: /api/lead stores the enquiry, forwards it to the CRM
    // and emails the UK team. Every check above is repeated server-side
    // (api/_lib/passport/leads.js).
    const f = form.elements;
    const payload = {
      kind: "demo",
      requestKey: leadRequestKey(),
      consent: consentShown(form),
      website: f.website ? f.website.value : "",
      fullName: f.fullName.value.trim(),
      email: f.email.value.trim(),
      phone: f.phone.value.trim(),
      practice: f.practice.value.trim(),
      profession: f.profession.value,
      postcode: f.postcode.value.trim(),
      magnificationInterest: f.magnificationInterest ? f.magnificationInterest.value : "",
      preferredContact: f.preferredContact ? f.preferredContact.value : "",
      message: f.message ? f.message.value.trim() : "",
    };
    submitLead(payload)
      .then(() => {
        statusEl.textContent = "Thanks. A PENTAX Loupes specialist will be in touch shortly to arrange your demonstration.";
        statusEl.className = "form-status form-status--success";
        form.reset();
        track("request_demo_final", {});
      })
      .catch((err) => {
        statusEl.textContent = err.message;
        statusEl.className = "form-status form-status--error";
      })
      .finally(() => {
        submitBtn.disabled = false;
        submitBtn.textContent = "Request a fitting & demonstration";
      });
  });
}

/* ---------------------------------------------------------------------- */
/* Populate data-driven sections from config.js                           */
/* ---------------------------------------------------------------------- */

function populateContent() {
  document.querySelectorAll("[data-contact-email]").forEach((el) => {
    el.textContent = siteConfig.contactEmail;
    el.href = `mailto:${siteConfig.contactEmail}`;
  });

  const phoneEls = document.querySelectorAll("[data-contact-phone]");
  phoneEls.forEach((el) => {
    if (siteConfig.phone) {
      el.textContent = siteConfig.phone;
      el.href = `tel:${siteConfig.phone}`;
    } else {
      el.closest("[data-contact-phone-row]")?.setAttribute("hidden", "");
    }
  });
}

/* ---------------------------------------------------------------------- */
/* Boot                                                                    */
/* ---------------------------------------------------------------------- */

function initLightbox() {
  const box = document.getElementById("lightbox");
  if (!box) return;
  const img = box.querySelector(".lightbox__img");
  const closeBtn = box.querySelector(".lightbox__close");
  const open = (src, alt) => {
    img.src = src; img.alt = alt || "";
    box.hidden = false; box.setAttribute("aria-hidden", "false");
    document.body.classList.add("no-scroll");
    closeBtn.focus();
  };
  const close = () => {
    box.hidden = true; box.setAttribute("aria-hidden", "true");
    img.removeAttribute("src");
    document.body.classList.remove("no-scroll");
  };
  // Delegated: any [data-zoom] whose photo has actually loaded opens fullscreen.
  document.addEventListener("click", (e) => {
    const fig = e.target.closest("[data-zoom]");
    if (!fig || box.contains(e.target)) return;
    const pic = fig.querySelector("img");
    if (!pic || pic.hidden || !pic.getAttribute("src") || fig.hidden) return;
    e.preventDefault();
    open(pic.currentSrc || pic.src, pic.alt);
  });
  closeBtn.addEventListener("click", close);
  box.addEventListener("click", (e) => { if (e.target === box) close(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !box.hidden) close(); });
}

document.addEventListener("DOMContentLoaded", () => {
  initLightbox();
  document.documentElement.classList.remove("no-js");
  populateContent();
  initNav();
  initNavSpy();
  bindFaq();
  initTestimonials();
  initDemoForm();
  initScrollReveals();
  initPassportFan();
  initCountUps();
  initPhotoSlots();
  initAmbientVideos();

  // Created before initColourSelectors() so its buttons can jump the tour
  // to a specific colour's real footage moment (see COLOUR_VIDEO_MOMENTS).
  let tour = null;
  const wrapperEl = document.getElementById("tour");
  if (wrapperEl) {
    tour = new PentaxProductTour.ProductTour({
      wrapperEl,
      railEl: document.getElementById("tour-rail"),
      videoEl: document.getElementById("tour-video"),
    });
    tour.start();
  }
  initOpeningLine();

  initColourSelectors(tour);
  initMagnificationSelectors(tour);
  initMagScrollStills();
  applyMagnificationDisplay(2.5); // sync displays + sample slot to the default
  initMagPrioritySlider();

  const configurator = initConfigurator();
  initDisciplineCards(configurator);

  document.querySelectorAll("[data-track='specialist_contact']").forEach((el) =>
    el.addEventListener("click", () => track("specialist_contact"))
  );
  document.querySelectorAll("[data-track='request_demo_hero']").forEach((el) =>
    el.addEventListener("click", () => track("request_demo_hero"))
  );
  // Every "Book a discovery call" link: book_call_hero, _nav, _trust,
  // _specialist, _magnification. They lead to /book, which redirects to the
  // CRM's booking page (see vercel.json).
  document.querySelectorAll("[data-track^='book_call_']").forEach((el) =>
    el.addEventListener("click", () => track(el.getAttribute("data-track")))
  );
});
