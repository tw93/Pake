// Injected only on macOS windows with a transparent title bar. The page starts
// below the bar, so this paints the bar with the color along the page's top
// edge and it reads as part of the page rather than a separate strip.
(function () {
  const SAMPLE_POINTS = [0.25, 0.5, 0.75];
  const MIN_ALPHA = 128;
  const SETTLE_DELAY_MS = 1500;
  const RGB_RE =
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d*(?:\.\d+)?))?\s*\)$/i;
  let probe = null;
  let lastSent = "";
  let pending = 0;
  let settle = 0;
  let warned = false;

  // Resolve common rgb()/rgba() computed values directly to avoid allocating a
  // 2D canvas or reading pixels back from the GPU on every sample; fall back to
  // a 1x1 canvas for oklch(), color(), and named CSS colors.
  function toRgb(value) {
    if (!value || value === "transparent") return null;
    const match = typeof value === "string" ? RGB_RE.exec(value.trim()) : null;
    if (match) {
      const alpha = match[4] === undefined ? 1 : Number(match[4]);
      if (!Number.isFinite(alpha) || Math.round(alpha * 255) < MIN_ALPHA) {
        return null;
      }
      const red = Math.round(Number(match[1]));
      const green = Math.round(Number(match[2]));
      const blue = Math.round(Number(match[3]));
      if (
        red >= 0 &&
        red <= 255 &&
        green >= 0 &&
        green <= 255 &&
        blue >= 0 &&
        blue <= 255
      ) {
        return { red, green, blue };
      }
    }
    if (!probe) {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      probe = canvas.getContext("2d", { willReadFrequently: true });
      if (!probe) return null;
    }
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = "rgba(0, 0, 0, 0)";
    probe.fillStyle = value;
    probe.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = probe.getImageData(0, 0, 1, 1).data;
    return alpha >= MIN_ALPHA ? { red, green, blue } : null;
  }

  function backgroundAt(x) {
    let element = document.elementFromPoint(x, 0);
    while (element) {
      const color = toRgb(window.getComputedStyle(element).backgroundColor);
      if (color) return color;
      element = element.parentElement;
    }
    return null;
  }

  // The most common of three samples along the top edge, so a sidebar or a
  // logo under one sample point does not decide the whole bar.
  function pageTopColor() {
    const width = window.innerWidth;
    if (!width) return null;
    const samples = SAMPLE_POINTS.map((share) =>
      backgroundAt(Math.floor(width * share)),
    );
    const keys = samples.map((color) =>
      color ? `${color.red},${color.green},${color.blue}` : "",
    );
    const majority = keys.findIndex(
      (key, index) => key && keys.indexOf(key, index + 1) !== -1,
    );
    return samples[majority === -1 ? 1 : majority];
  }

  // Before the page paints its top edge (or when it is see-through there),
  // the page's own theme-color still says what the bar should be. A tag with
  // a media query counts only while that query matches.
  function themeColor() {
    const tags = document.querySelectorAll?.('meta[name="theme-color"]') || [];
    for (const tag of tags) {
      const media = tag.getAttribute("media");
      if (media && !window.matchMedia?.(media)?.matches) continue;
      const color = toRgb(tag.getAttribute("content"));
      if (color) return color;
    }
    return null;
  }

  function update() {
    pending = 0;
    const color = pageTopColor() || themeColor();
    if (!color) return;
    const key = `${color.red},${color.green},${color.blue}`;
    if (key === lastSent) return;
    const invoke = window.__PAKE_NATIVE__?.core?.invoke;
    if (!invoke) return;
    lastSent = key;
    // Pages outside the configured origin have no IPC grant; warn once and
    // keep the last color rather than retrying repeatedly.
    invoke("set_title_bar_color", color).catch((error) => {
      if (warned) return;
      warned = true;
      console.warn("[Pake] Failed to color the title bar:", error);
    });
  }

  function clearSettle() {
    if (settle) {
      clearTimeout(settle);
      settle = 0;
    }
  }

  function scheduleSettle() {
    if (document.hidden) return;
    clearSettle();
    settle = setTimeout(() => {
      settle = 0;
      if (!document.hidden) update();
    }, SETTLE_DELAY_MS);
  }

  function schedule(withSettle = false) {
    if (!pending) pending = setTimeout(update, 150);
    if (withSettle) scheduleSettle();
  }

  function isThemeColorMeta(node) {
    return (
      node?.nodeName?.toUpperCase?.() === "META" &&
      node.getAttribute?.("name")?.toLowerCase?.() === "theme-color"
    );
  }

  function hookHistory(name) {
    const history = window.history;
    const original = history?.[name];
    if (typeof original !== "function") return;
    try {
      history[name] = function (...args) {
        const result = original.apply(this, args);
        schedule(true);
        return result;
      };
    } catch {
      // Ignore read-only history implementations.
    }
  }

  function start() {
    update();
    if (!document.hidden) scheduleSettle();
    const observer = new MutationObserver(() => schedule());
    const attributes = {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    };
    observer.observe(document.documentElement, attributes);
    if (document.body) observer.observe(document.body, attributes);
    if (document.head) {
      const headObserver = new MutationObserver((records) => {
        for (const record of records || []) {
          if (isThemeColorMeta(record.target)) {
            schedule();
            return;
          }
          for (const node of record.addedNodes || []) {
            if (isThemeColorMeta(node)) {
              schedule();
              return;
            }
          }
          for (const node of record.removedNodes || []) {
            if (isThemeColorMeta(node)) {
              schedule();
              return;
            }
          }
        }
      });
      headObserver.observe(document.head, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["content", "media"],
      });
    }
    // Event-driven sampling with a single bounded settle timer instead of a
    // perpetual setInterval, so idle, blurred, and hidden apps stay quiet and
    // let macOS App Nap engage. Page events still sample while hidden so
    // windows revealed after load are already colored.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        clearSettle();
      } else {
        schedule(true);
      }
    });
    document.addEventListener(
      "click",
      () => {
        if (!document.hidden) schedule(true);
      },
      { capture: true, passive: true },
    );
    window.addEventListener("focus", () => schedule(true));
    window.addEventListener("blur", clearSettle);
    window.addEventListener("load", () => schedule(true));
    window.addEventListener("pageshow", () => schedule(true));
    window.addEventListener("resize", () => schedule());
    window.addEventListener("popstate", () => schedule(true));
    window.addEventListener("hashchange", () => schedule(true));
    window
      .matchMedia?.("(prefers-color-scheme: dark)")
      ?.addEventListener?.("change", () => schedule(true));
    hookHistory("pushState");
    hookHistory("replaceState");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
