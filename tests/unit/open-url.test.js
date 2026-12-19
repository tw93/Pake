import fs from "fs";
import path from "path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

function loadOpenUrlContext({
  userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  promptResult = "",
  pagePopup = false,
} = {}) {
  const source = ["link_policy.js", "event.js"]
    .map((file) =>
      fs.readFileSync(
        path.join(process.cwd(), "src-tauri/src/inject", file),
        "utf-8",
      ),
    )
    .join("\n");

  const listeners = {};
  const promptMock = vi.fn(() => promptResult);
  const location = {
    href: "https://example.com/app",
    origin: "https://example.com",
    pathname: "/app",
    reload: () => {},
  };

  const context = {
    console,
    URL,
    Date,
    Event,
    EventTarget,
    Notification: function Notification() {},
    setTimeout,
    clearTimeout,
    scrollTo: () => {},
    navigator: {
      userAgent,
      language: "en-US",
    },
    window: {
      history: { back: () => {}, forward: () => {} },
      location,
      localStorage: { getItem: () => null, setItem: () => {} },
      addEventListener: (type, handler, options) => {
        (listeners[type] ||= []).push({ handler, options });
      },
      dispatchEvent: () => {},
      getSelection: () => ({ toString: () => "" }),
      open: () => ({}),
      prompt: promptMock,
      isAuthLink: () => false,
      isAuthPopup: () => false,
      pakeConfig: { page_popup: pagePopup },
      __PAKE_NATIVE__: {
        core: { invoke: () => Promise.resolve() },
        window: {
          getCurrentWindow: () => ({
            startDragging: () => {},
            isFullscreen: () => Promise.resolve(false),
            setFullscreen: () => {},
          }),
        },
      },
    },
    document: {
      addEventListener: (type, handler, options) => {
        (listeners[type] ||= []).push({ handler, options });
      },
      createElement: () => ({
        style: {},
        setAttribute: () => {},
        remove: () => {},
      }),
      getElementById: () => null,
      getElementsByTagName: () => [{ style: {} }],
      body: {
        scrollHeight: 0,
        appendChild: () => {},
        removeChild: () => {},
      },
      activeElement: { tagName: "BODY" },
      execCommand: () => true,
    },
  };
  context.window.navigator = context.navigator;

  runInNewContext(source, context);
  listeners.DOMContentLoaded[0].handler();

  return {
    location,
    promptMock,
    parseOpenUrlInput: context.parseOpenUrlInput,
    dispatchKeydown(event) {
      for (const { handler } of listeners.keydown || []) {
        handler(event);
      }
    },
  };
}

describe("in-app Open URL shortcut (Ctrl+Shift+L on Windows/Linux)", () => {
  it("parses valid web URLs and rejects unsafe schemes", () => {
    const { parseOpenUrlInput } = loadOpenUrlContext();
    expect(parseOpenUrlInput("https://app.example.com/magic?t=1")).toBe(
      "https://app.example.com/magic?t=1",
    );
    expect(parseOpenUrlInput("http://localhost:3000/callback")).toBe(
      "http://localhost:3000/callback",
    );
    expect(parseOpenUrlInput("example.com/auth")).toBe(
      "https://example.com/auth",
    );
    expect(parseOpenUrlInput("localhost:8080/login")).toBe(
      "https://localhost:8080/login",
    );
    for (const bad of [
      null,
      "",
      "   ",
      "hello",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "tauri://localhost/index.html",
      "data:text/html,hi",
      "ftp://example.com/a",
    ]) {
      expect(parseOpenUrlInput(bad)).toBeNull();
    }
  });

  it("navigates on Ctrl+Shift+L when a valid URL is entered", () => {
    const ctx = loadOpenUrlContext({
      promptResult: "https://example.com/login/callback?code=42",
    });
    const event = {
      key: "L",
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
      repeat: false,
      defaultPrevented: false,
      preventDefault: vi.fn(),
    };
    ctx.dispatchKeydown(event);
    expect(ctx.promptMock).toHaveBeenCalledTimes(1);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(ctx.location.href).toBe(
      "https://example.com/login/callback?code=42",
    );
  });

  it("ignores unsafe schemes, popup windows, and page-handled events", () => {
    const unsafeCtx = loadOpenUrlContext({
      promptResult: "javascript:alert(1)",
    });
    unsafeCtx.dispatchKeydown({
      key: "L",
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
      repeat: false,
      defaultPrevented: false,
      preventDefault: vi.fn(),
    });
    expect(unsafeCtx.location.href).toBe("https://example.com/app");

    const popupCtx = loadOpenUrlContext({
      promptResult: "https://example.com/other",
      pagePopup: true,
    });
    popupCtx.dispatchKeydown({
      key: "L",
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
      repeat: false,
      defaultPrevented: false,
      preventDefault: vi.fn(),
    });
    expect(popupCtx.promptMock).not.toHaveBeenCalled();

    const preventedCtx = loadOpenUrlContext({
      promptResult: "https://example.com/other",
    });
    preventedCtx.dispatchKeydown({
      key: "L",
      ctrlKey: true,
      shiftKey: true,
      altKey: false,
      metaKey: false,
      repeat: false,
      defaultPrevented: true,
      preventDefault: vi.fn(),
    });
    expect(preventedCtx.promptMock).not.toHaveBeenCalled();
  });
});
