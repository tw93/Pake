import fs from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const source = fs.readFileSync(
  path.join(process.cwd(), "src-tauri/src/inject/toast.js"),
  "utf-8",
);

function element() {
  const node = {
    style: {},
    children: [],
    parent: null,
    listeners: {},
    setAttribute(name, value) {
      node[name] = value;
    },
    addEventListener(type, handler) {
      node.listeners[type] = handler;
    },
    appendChild(child) {
      child.parent = node;
      node.children.push(child);
    },
    remove() {
      node.parent.children.splice(node.parent.children.indexOf(node), 1);
      node.parent = null;
    },
    get isConnected() {
      return node.isBody || !!node.parent?.isConnected;
    },
    get childElementCount() {
      return node.children.length;
    },
  };
  return node;
}

describe("in-page notices", () => {
  let body, window, invoke;

  beforeEach(() => {
    vi.useFakeTimers();
    body = Object.assign(element(), { isBody: true });
    invoke = vi.fn(() => Promise.resolve());
    window = { __PAKE_NATIVE__: { core: { invoke } } };
    window.top = window;
    runInNewContext(source, {
      window,
      setTimeout,
      document: {
        body,
        createElement: element,
        addEventListener: (_type, handler) => handler(),
      },
    });
  });

  it("stacks a second notice instead of covering the first", () => {
    window.pakeToast("Downloading…");
    window.pakeToast("Downloaded", "reveal_download");
    expect(body.children).toHaveLength(1);
    const [stack] = body.children;
    expect(stack.role).toBe("status");
    expect(stack.children.map((node) => node.textContent)).toEqual([
      "Downloading…",
      "Downloaded",
    ]);

    stack.children[1].listeners.click();
    expect(invoke).toHaveBeenCalledWith("reveal_download");
  });

  it("leaves nothing in the page once every notice is gone", () => {
    window.pakeToast("One");
    vi.advanceTimersByTime(3500);
    expect(body.children).toHaveLength(0);
    window.pakeToast("Two");
    expect(body.children[0].children).toHaveLength(1);
  });
});
