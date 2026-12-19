import fs from "fs";
import path from "path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(
  path.join(process.cwd(), "gallery/apps/xiaohongshu.js"),
  "utf-8",
);

class FakeElement {
  constructor(tag, { ariaLabel = "", title = "", textContent = "" } = {}) {
    this.tagName = tag.toUpperCase();
    this.attributes = {};
    if (ariaLabel) this.attributes["aria-label"] = ariaLabel;
    if (title) this.attributes.title = title;
    this.textContent = textContent;
    this.dataset = {};
    this.style = {};
    this.parentElement = null;
    this.children = [];
    this.isConnected = true;
    this.clicks = 0;
    this.listeners = {};
  }

  getAttribute(name) {
    return this.attributes[name] ?? null;
  }

  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  matches(selector) {
    return selector
      .split(",")
      .map((s) => s.trim())
      .some((part) => {
        if (part === 'button[aria-label="关闭 AI 对话"]') {
          return (
            this.tagName === "BUTTON" &&
            this.attributes["aria-label"] === "关闭 AI 对话"
          );
        }
        if (part === 'button[aria-label="收起 AI 对话"]') {
          return (
            this.tagName === "BUTTON" &&
            this.attributes["aria-label"] === "收起 AI 对话"
          );
        }
        if (part === "input" || part === "textarea") {
          return this.tagName === part.toUpperCase();
        }
        if (part === "[contenteditable='true']") {
          return this.attributes.contenteditable === "true";
        }
        return false;
      });
  }

  closest(selector) {
    for (let cur = this; cur; cur = cur.parentElement) {
      if (cur instanceof FakeElement && cur.matches(selector)) return cur;
    }
    return null;
  }

  querySelector(selector) {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }

  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }

  click() {
    this.clicks += 1;
    for (const fn of this.listeners.click || []) {
      fn({
        button: 0,
        preventDefault() {},
        stopPropagation() {},
      });
    }
  }
}

function createHarness(initialUrl, initialNodes = []) {
  const body = new FakeElement("body");
  for (const node of initialNodes) body.appendChild(node);

  let observerCallback = null;
  const docListeners = {};
  const location = new URL(initialUrl);
  const loc = {
    href: location.href,
    hostname: location.hostname,
    pathname: location.pathname,
  };

  const document = {
    body,
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: () => [],
    addEventListener: (type, fn) => {
      (docListeners[type] ||= []).push(fn);
    },
  };

  class MutationObserver {
    constructor(cb) {
      observerCallback = cb;
    }
    observe() {}
  }

  runInNewContext(source, {
    location: loc,
    document,
    Element: FakeElement,
    MutationObserver,
    console,
  });

  return {
    body,
    loc,
    pointerDown(target) {
      for (const fn of docListeners.pointerdown || []) {
        fn({ target });
      }
    },
    mount(node) {
      body.appendChild(node);
      if (observerCallback) {
        observerCallback([{ addedNodes: [node] }]);
      }
    },
  };
}

describe("xiaohongshu gallery recipe script", () => {
  it("auto-closes unsolicited Diandian AI on load and route changes while allowing manual AI clicks", () => {
    const filterBtn = new FakeElement("button", { textContent: "筛选" });
    const initialClose = new FakeElement("button", {
      ariaLabel: "关闭 AI 对话",
    });
    const harness = createHarness(
      "https://www.xiaohongshu.com/search_result?keyword=pake",
      [filterBtn, initialClose],
    );

    expect(initialClose.clicks).toBe(1);
    expect(harness.body.children).toContain(filterBtn);

    // Repeating mutation with the already-closed button does not click again.
    harness.mount(initialClose);
    expect(initialClose.clicks).toBe(1);

    // Unsolicited late mount on the same search route closes automatically.
    const drawer = new FakeElement("div");
    const lateClose = new FakeElement("button", { ariaLabel: "关闭 AI 对话" });
    drawer.appendChild(lateClose);
    harness.mount(drawer);
    expect(lateClose.clicks).toBe(1);

    // User intentionally clicks the "点点 AI" button -> manual open stays open!
    const aiEntry = new FakeElement("button", { textContent: "点点 AI" });
    harness.body.appendChild(aiEntry);
    harness.pointerDown(aiEntry);

    const manualDrawer = new FakeElement("div");
    const manualClose = new FakeElement("button", {
      ariaLabel: "关闭 AI 对话",
    });
    manualDrawer.appendChild(manualClose);
    harness.mount(manualDrawer);
    expect(manualClose.clicks).toBe(0);

    // Navigating to a new search route resets manualOpen and auto-closes again.
    harness.loc.href = "https://www.xiaohongshu.com/search_result?keyword=mac";
    harness.loc.pathname = "/search_result";
    const nextDrawer = new FakeElement("div");
    const nextClose = new FakeElement("button", { ariaLabel: "关闭 AI 对话" });
    nextDrawer.appendChild(nextClose);
    harness.mount(nextDrawer);
    expect(nextClose.clicks).toBe(1);
  });

  it("skips observer scans on livestream hosts, /live routes, and leaf non-button nodes", () => {
    const liveClose = new FakeElement("button", { ariaLabel: "关闭 AI 对话" });
    createHarness("https://live.xiaohongshu.com/room/123", [liveClose]);
    expect(liveClose.clicks).toBe(0);

    const harness = createHarness("https://www.xiaohongshu.com/live/999");
    const liveDrawer = new FakeElement("div");
    const liveDrawerClose = new FakeElement("button", {
      ariaLabel: "关闭 AI 对话",
    });
    liveDrawer.appendChild(liveDrawerClose);
    harness.mount(liveDrawer);
    expect(liveDrawerClose.clicks).toBe(0);

    const searchHarness = createHarness(
      "https://www.xiaohongshu.com/search_result?keyword=test",
    );
    let queries = 0;
    const danmakuSpan = new FakeElement("span", { textContent: "hello" });
    danmakuSpan.querySelector = () => {
      queries += 1;
      return null;
    };
    searchHarness.mount(danmakuSpan);
    expect(queries).toBe(0);
  });
});
