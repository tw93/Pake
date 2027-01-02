import fs from "fs";
import path from "path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(
  path.join(process.cwd(), "src-tauri/src/inject/title_bar.js"),
  "utf-8",
);

// Colors are written as "r,g,b,a" so the fake canvas can resolve them without
// a real CSS parser; anything else behaves like an unsupported value.
function parse(value) {
  const parts = String(value).split(",").map(Number);
  return parts.length === 4 && parts.every((n) => Number.isFinite(n))
    ? parts
    : null;
}

function element(background, parentElement = null) {
  return { background, parentElement };
}

function loadTitleBar({
  columns,
  width = 1000,
  metas = [],
  matching = [],
  hidden = false,
}) {
  const calls = [];
  let current = columns;
  let nextTimerId = 1;
  const timers = new Map();
  let intervalCalls = 0;
  let canvasCreates = 0;
  const observers = [];
  const docListeners = {};
  const winListeners = {};
  const history = {
    pushState() {},
    replaceState() {},
  };
  const context = {
    console,
    setTimeout: (callback, delay = 0) => {
      const id = nextTimerId++;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
    },
    setInterval: () => {
      intervalCalls += 1;
      return 1;
    },
    MutationObserver: class {
      constructor(callback) {
        this.callback = callback;
        this.targets = [];
        observers.push(this);
      }
      observe(target) {
        this.targets.push(target);
      }
    },
    document: {
      readyState: "complete",
      hidden,
      documentElement: { tag: "html" },
      body: { tag: "body" },
      head: { tag: "head" },
      addEventListener(type, handler) {
        docListeners[type] = docListeners[type] || [];
        docListeners[type].push(handler);
      },
      createElement() {
        canvasCreates += 1;
        let fill = [0, 0, 0, 0];
        return {
          getContext: () => ({
            clearRect() {},
            fillRect() {},
            set fillStyle(value) {
              const parsed = parse(value);
              if (parsed) fill = parsed;
            },
            getImageData: () => ({ data: fill }),
          }),
        };
      },
      querySelectorAll: (selector) =>
        selector === 'meta[name="theme-color"]'
          ? metas.map((attributes) => ({
              getAttribute: (name) => attributes[name] ?? null,
            }))
          : [],
      elementFromPoint(x) {
        const column = Math.min(2, Math.floor((x / width) * 3));
        return current[column];
      },
    },
    window: {
      innerWidth: width,
      history,
      addEventListener(type, handler) {
        winListeners[type] = winListeners[type] || [];
        winListeners[type].push(handler);
      },
      matchMedia: (query) => ({ matches: matching.includes(query) }),
      getComputedStyle: (node) => ({ backgroundColor: node.background }),
      __PAKE_NATIVE__: {
        core: {
          invoke(command, args) {
            calls.push({ command, args });
            return Promise.resolve();
          },
        },
      },
    },
  };
  context.window.document = context.document;
  runInNewContext(source, context);
  const flushTimers = (maxDelay = Infinity) => {
    const due = [...timers.entries()]
      .filter(([, entry]) => entry.delay <= maxDelay)
      .sort((a, b) => a[1].delay - b[1].delay);
    for (const [id, entry] of due) {
      if (!timers.has(id)) continue;
      timers.delete(id);
      entry.callback();
    }
  };
  return {
    calls,
    get intervalCalls() {
      return intervalCalls;
    },
    get canvasCreates() {
      return canvasCreates;
    },
    get pendingTimerCount() {
      return timers.size;
    },
    // A page mutation followed by the debounce timer firing.
    repaint(next) {
      current = next;
      observers[0]?.callback([]);
      flushTimers(200);
    },
    mutateHead(records, next) {
      if (next) current = next;
      observers[1]?.callback(records);
      flushTimers(200);
    },
    flushAll(next) {
      if (next) current = next;
      flushTimers(Infinity);
    },
    setHidden(nextHidden, next) {
      if (next) current = next;
      context.document.hidden = nextHidden;
      for (const fn of docListeners.visibilitychange || []) fn();
      flushTimers(200);
    },
    click(next) {
      if (next) current = next;
      for (const fn of docListeners.click || []) fn();
      flushTimers(200);
    },
    pushState(next) {
      if (next) current = next;
      history.pushState({}, "", "/next");
      flushTimers(200);
    },
    fireWindowEvent(type, next) {
      if (next) current = next;
      for (const fn of winListeners[type] || []) fn();
      flushTimers(200);
    },
  };
}

describe("macOS transparent title bar color", () => {
  it("sends the color most of the top edge shares", () => {
    const white = element("255,255,255,255");
    const logo = element("240,240,240,255");
    const { calls } = loadTitleBar({ columns: [white, logo, white] });
    expect(calls).toEqual([
      {
        command: "set_title_bar_color",
        args: { red: 255, green: 255, blue: 255 },
      },
    ]);
  });

  it("walks up past transparent layers to the painted ancestor", () => {
    const page = element("20,20,24,255");
    const overlay = element("0,0,0,0", page);
    const { calls } = loadTitleBar({ columns: [overlay, overlay, overlay] });
    expect(calls[0].args).toEqual({ red: 20, green: 20, blue: 24 });
  });

  it("uses the center sample when all three differ", () => {
    const { calls } = loadTitleBar({
      columns: [
        element("10,10,10,255"),
        element("200,100,50,255"),
        element("90,90,90,255"),
      ],
    });
    expect(calls[0].args).toEqual({ red: 200, green: 100, blue: 50 });
  });

  it("sends again only when the top color changes", () => {
    const white = element("255,255,255,255");
    const { calls, repaint } = loadTitleBar({ columns: [white, white, white] });
    repaint([white, white, white]);
    expect(calls).toHaveLength(1);
    const dark = element("30,30,30,255");
    repaint([dark, dark, dark]);
    expect(calls.map((call) => call.args.red)).toEqual([255, 30]);
  });

  it("falls back to the theme-color whose media query matches", () => {
    const clear = element("0,0,0,0");
    const { calls } = loadTitleBar({
      columns: [clear, clear, clear],
      metas: [
        { content: "250,250,250,255", media: "(prefers-color-scheme: light)" },
        { content: "18,18,20,255", media: "(prefers-color-scheme: dark)" },
      ],
      matching: ["(prefers-color-scheme: dark)"],
    });
    expect(calls[0].args).toEqual({ red: 18, green: 18, blue: 20 });
  });

  it("prefers the painted top edge over the theme-color", () => {
    const page = element("40,40,40,255");
    const { calls } = loadTitleBar({
      columns: [page, page, page],
      metas: [{ content: "250,250,250,255" }],
    });
    expect(calls[0].args).toEqual({ red: 40, green: 40, blue: 40 });
  });

  it("leaves the native color alone when nothing on top is painted", () => {
    const clear = element("0,0,0,0");
    const { calls } = loadTitleBar({ columns: [clear, clear, null] });
    expect(calls).toEqual([]);
  });

  it("uses no perpetual interval and cancels settle timers when hidden or blurred", () => {
    const white = element("255,255,255,255");
    const dark = element("24,24,28,255");
    const navy = element("12,24,48,255");
    const slate = element("50,60,70,255");
    const harness = loadTitleBar({
      columns: [white, white, white],
      hidden: true,
    });
    expect(harness.intervalCalls).toBe(0);
    expect(harness.pendingTimerCount).toBe(0);
    expect(harness.calls).toHaveLength(1);
    expect(harness.calls[0].args).toEqual({ red: 255, green: 255, blue: 255 });

    // Becoming visible resamples immediately and schedules one bounded settle.
    harness.setHidden(false, [dark, dark, dark]);
    expect(harness.calls).toHaveLength(2);
    expect(harness.calls[1].args).toEqual({ red: 24, green: 24, blue: 28 });
    expect(harness.pendingTimerCount).toBe(1);

    // Blurring the window clears the settle timer so idle background apps do not wake.
    harness.fireWindowEvent("blur");
    expect(harness.pendingTimerCount).toBe(0);

    // SPA pushState, click, and popstate sample and settle once, then go silent.
    harness.pushState([navy, navy, navy]);
    expect(harness.calls).toHaveLength(3);
    expect(harness.calls[2].args).toEqual({ red: 12, green: 24, blue: 48 });
    harness.flushAll([slate, slate, slate]);
    expect(harness.calls).toHaveLength(4);
    expect(harness.calls[3].args).toEqual({ red: 50, green: 60, blue: 70 });
    expect(harness.pendingTimerCount).toBe(0);

    // Hiding the document clears any pending settle timer immediately.
    harness.click([white, white, white]);
    expect(harness.pendingTimerCount).toBe(1);
    harness.setHidden(true);
    expect(harness.pendingTimerCount).toBe(0);
  });

  it("keeps sampling on page events while hidden and on focus reveal", () => {
    const white = element("255,255,255,255");
    const dark = element("24,24,28,255");
    const navy = element("12,24,48,255");
    const harness = loadTitleBar({
      columns: [white, white, white],
      hidden: true,
    });
    expect(harness.calls).toHaveLength(1);

    // The page finishes loading and repaints while its window is still hidden.
    harness.fireWindowEvent("load", [dark, dark, dark]);
    expect(harness.calls).toHaveLength(2);
    expect(harness.calls[1].args).toEqual({ red: 24, green: 24, blue: 28 });
    harness.repaint([navy, navy, navy]);
    expect(harness.calls).toHaveLength(3);

    // Focus triggers a fresh sample even if visibilitychange never fired.
    harness.fireWindowEvent("focus", [white, white, white]);
    expect(harness.calls).toHaveLength(4);
    expect(harness.calls[3].args).toEqual({ red: 255, green: 255, blue: 255 });
  });

  it("parses rgb() and rgba() directly without creating a canvas and ignores non-theme head mutations", () => {
    const bg = element("rgb(17, 24, 39)");
    const transparent = element("rgba(0, 0, 0, 0)", bg);
    const harness = loadTitleBar({
      columns: [transparent, transparent, transparent],
    });
    expect(harness.calls).toEqual([
      {
        command: "set_title_bar_color",
        args: { red: 17, green: 24, blue: 39 },
      },
    ]);
    expect(harness.canvasCreates).toBe(0);

    // Unread-count <title> mutations in <head> must not wake the sampler.
    const nextColor = element("rgb(240, 240, 240)");
    harness.mutateHead(
      [{ target: { nodeName: "TITLE" } }],
      [nextColor, nextColor, nextColor],
    );
    expect(harness.calls).toHaveLength(1);

    // A theme-color <meta> mutation does trigger a sample.
    harness.mutateHead(
      [
        {
          target: {
            nodeName: "META",
            getAttribute: (name) => (name === "name" ? "theme-color" : null),
          },
        },
      ],
      [nextColor, nextColor, nextColor],
    );
    expect(harness.calls).toHaveLength(2);
    expect(harness.calls[1].args).toEqual({ red: 240, green: 240, blue: 240 });
  });
});
