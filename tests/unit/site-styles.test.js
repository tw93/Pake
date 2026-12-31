import fs from "fs";
import path from "path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

// style.js is injected into every app, including sites users package
// themselves, so site tweaks must only load on their own hosts.
const source = fs.readFileSync(
  path.join(process.cwd(), "src-tauri/src/inject/style.js"),
  "utf-8",
);

function injectedStyles(
  hostname,
  { mac = true, immersive = true, pakeConfig = {} } = {},
) {
  const styles = {};
  let onReady;
  runInNewContext(source, {
    navigator: { userAgent: mac ? "Macintosh" : "Windows NT 10.0" },
    hasImmersiveHeader: () => immersive,
    window: {
      location: { hostname },
      pakeConfig,
      __PAKE_INJECT_STYLE__: (css, id) => {
        styles[id] = css;
      },
      addEventListener: (type, handler) => {
        if (type === "DOMContentLoaded") onReady = handler;
      },
    },
  });
  onReady();
  return {
    content: styles["pake-content-style"] || "",
    immersive: styles["pake-top-padding-style"] || "",
  };
}

describe("site styles", () => {
  it("gives an unrelated site only the global rules", () => {
    const { content, immersive } = injectedStyles("example.com");

    expect(content).toContain("html::-webkit-scrollbar");
    expect(content).not.toMatch(/#react-root|#__next|\.copyright/);
    expect(immersive).toContain("#pake-top-dom");
    expect(immersive).not.toMatch(/padding-top|margin-left/);
  });

  it("loads a site's rules on its host and subdomains", () => {
    expect(injectedStyles("music.youtube.com").immersive).toContain(
      "ytmusic-nav-bar",
    );
    expect(injectedStyles("www.notion.so").immersive).toContain(
      ".notion-sidebar",
    );
    expect(injectedStyles("grok.com").immersive).toContain(
      '#grok-app-root [data-sidebar="sidebar"]',
    );
    expect(injectedStyles("grok.com").immersive).not.toContain(
      ".flex.w-full.h-full.overflow-hidden",
    );
  });

  it("omits removed brittle site content hacks and hashed selectors", () => {
    expect(injectedStyles("youtube.com").content).not.toContain("#masthead-ad");
    expect(injectedStyles("x.com").content).not.toContain("#react-root");
    expect(injectedStyles("xiaohongshu.com").content).not.toContain(
      ".avatar.logged-in",
    );
    expect(injectedStyles("xiaohongshu.com").immersive).toContain(
      "#header-area .logoIcon .user-info",
    );
    expect(injectedStyles("chat.deepseek.com").immersive).not.toContain(
      "._5a20a69",
    );
    expect(injectedStyles("v.flomoapp.com").content).not.toContain(
      "#footer-wrapper",
    );
    expect(injectedStyles("qwerty.kaiyi.cool").content).not.toContain(
      "footer.justify-center",
    );
    expect(injectedStyles("lizhi.dengdengju.com").content).not.toContain(
      "a:nth-child(3)",
    );
  });

  it("does not match lookalike hosts", () => {
    expect(injectedStyles("notyoutube.com").immersive).not.toContain(
      "ytd-masthead",
    );
    expect(injectedStyles("youtube.com.example.org").immersive).not.toContain(
      "ytd-masthead",
    );
    expect(injectedStyles("notnotion.so").immersive).not.toContain(
      ".notion-sidebar",
    );
    expect(injectedStyles("notexcalidraw.com").content).not.toContain(
      ".excalidraw-container",
    );
  });

  it("paints excalidraw's theme background so the transparent title bar matches light mode", () => {
    const { content, immersive } = injectedStyles("excalidraw.com");
    expect(content).toContain("html:not(.dark) body");
    expect(content).toContain(".excalidraw.excalidraw-container");
    expect(content).toContain(
      "background-color: var(--default-bg-color, #fff);",
    );
    expect(immersive).toContain(".App-menu.App-menu_top");
  });

  it("keeps site immersive spacing to the macOS hidden title bar", () => {
    expect(injectedStyles("youtube.com").immersive).toContain("ytd-masthead");
    expect(
      injectedStyles("youtube.com", { mac: false }).immersive,
    ).not.toContain("ytd-masthead");
    expect(injectedStyles("youtube.com", { immersive: false }).immersive).toBe(
      "",
    );
  });

  it("keeps global and window immersive rules when site_styles is false", () => {
    const off = injectedStyles("youtube.com", {
      pakeConfig: { site_styles: false },
    });
    expect(off.content).toContain("html::-webkit-scrollbar");
    // The window's own rules stay: the drag strip and the traffic-light room.
    expect(off.immersive).toContain("#pake-top-dom");
    expect(off.immersive).toContain("ytd-masthead");
  });

  it("stabilizes X sticky timeline headers on macOS WKWebView when site_styles is on", () => {
    const mac = injectedStyles("x.com", { mac: true });
    expect(mac.content).toContain(
      '[data-testid="primaryColumn"] > div > div:first-child',
    );
    expect(mac.content).toContain("main header[data-page-header]");
    expect(mac.content).toContain("top: 0 !important;");
    expect(mac.content).toContain("backdrop-filter: none !important;");
    expect(mac.content).toContain("rgb(21, 32, 43)");
    expect(mac.content).not.toContain("#react-root");

    const twitter = injectedStyles("twitter.com", { mac: true });
    expect(twitter.content).toContain("main header[data-page-header]");

    const win = injectedStyles("x.com", { mac: false });
    expect(win.content).not.toContain("data-page-header");

    const restyled = injectedStyles("x.com", {
      mac: true,
      pakeConfig: { site_styles: false },
    });
    expect(restyled.content).not.toContain("data-page-header");
  });
});
