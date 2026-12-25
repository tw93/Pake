import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(
  path.join(process.cwd(), "src-tauri/src/inject/bridge.js"),
  "utf-8",
);

function load(internals) {
  const window = {};
  if (internals) window.__TAURI_INTERNALS__ = internals;
  vm.runInNewContext(source, { window });
  return window;
}

describe("Pake's native bridge", () => {
  it("leaves no Tauri global API name for a page to find", () => {
    const window = load({ invoke: () => Promise.resolve() });

    expect("__TAURI__" in window).toBe(false);
    expect(Object.keys(window)).toEqual(["__TAURI_INTERNALS__"]);
    expect(typeof window.__PAKE_NATIVE__.core.invoke).toBe("function");
  });

  it("is the only way Pake's injected scripts reach the native side", () => {
    const dir = path.join(process.cwd(), "src-tauri/src/inject");
    const scripts = fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".js") && name !== "custom.js");

    expect(scripts.length).toBeGreaterThan(10);
    for (const name of scripts) {
      const script = fs.readFileSync(path.join(dir, name), "utf-8");
      expect(script.includes("__TAURI__"), name).toBe(false);
    }
    const conf = JSON.parse(
      fs.readFileSync(
        path.join(process.cwd(), "src-tauri/tauri.conf.json"),
        "utf-8",
      ),
    );
    expect(conf.app.withGlobalTauri).toBe(false);
  });

  it("sends the window commands Tauri's own API sends", async () => {
    const calls = [];
    const window = load({
      metadata: { currentWindow: { label: "pake-2" } },
      invoke: (command, args) => {
        calls.push([command, args]);
        return Promise.resolve(command.endsWith("is_fullscreen"));
      },
    });
    const appWindow = window.__PAKE_NATIVE__.window.getCurrentWindow();

    await appWindow.startDragging();
    await appWindow.setFullscreen(false);
    await appWindow.close();
    expect(await appWindow.isFullscreen()).toBe(true);
    await appWindow.toggleMaximize();
    await appWindow.maximize();
    await appWindow.minimize();
    await appWindow.setResizable(true);
    await appWindow.theme();
    await window.__PAKE_NATIVE__.shell.open("https://example.com");
    await window.__PAKE_NATIVE__.core.invoke("set_zoom", { percent: 90 });

    expect(calls).toEqual([
      ["plugin:window|start_dragging", { label: "pake-2" }],
      ["plugin:window|set_fullscreen", { label: "pake-2", value: false }],
      ["plugin:window|close", { label: "pake-2" }],
      ["plugin:window|is_fullscreen", { label: "pake-2" }],
      ["plugin:window|toggle_maximize", { label: "pake-2" }],
      ["plugin:window|maximize", { label: "pake-2" }],
      ["plugin:window|minimize", { label: "pake-2" }],
      ["plugin:window|set_resizable", { label: "pake-2", value: true }],
      ["plugin:window|theme", { label: "pake-2" }],
      [
        "plugin:opener|open_url",
        { url: "https://example.com", with: undefined },
      ],
      ["set_zoom", { percent: 90 }],
    ]);
  });

  it("rejects instead of throwing where the page has no native side", async () => {
    const window = load();

    await expect(
      window.__PAKE_NATIVE__.core.invoke("set_zoom", { percent: 90 }),
    ).rejects.toThrow("native bridge unavailable");
  });

  it("asks for links and zoom without IPC only where the command is denied", async () => {
    const run = async (error, { framed = false } = {}) => {
      const opened = [];
      const window = {
        open: (url, name) => opened.push([url, name]),
        __TAURI_INTERNALS__: { invoke: () => Promise.reject(error) },
      };
      window.top = framed ? {} : window;
      vm.runInNewContext(source, { window });
      const { openExternal, setZoom } = window.__PAKE_NATIVE__.core;
      const failures = [];
      await openExternal("https://outside.example/a?b=1&c=2").catch((reason) =>
        failures.push(reason),
      );
      await setZoom(110).catch((reason) => failures.push(reason));
      return { opened, failures: failures.length };
    };
    const request = "https://native.pake.invalid/__PAKE_PAGE_REQUEST_TOKEN__/";
    const asked = [
      [
        `${request}open?value=https%3A%2F%2Foutside.example%2Fa%3Fb%3D1%26c%3D2`,
        "_blank",
      ],
      [`${request}zoom?value=110`, "_blank"],
    ];

    for (const denied of [
      "plugin:opener|open_url not allowed. Permissions associated with this command: opener:allow-open-url",
      "Command set_zoom not allowed by ACL",
    ]) {
      expect(await run(denied)).toEqual({ opened: asked, failures: 0 });
    }
    // A refusal of the address itself, or a failure to open it, stays one.
    expect(await run("Not allowed to open url file:///x")).toEqual({
      opened: [],
      failures: 2,
    });
    // WebView2 runs the script in subframes, which hand links to the top page.
    expect(
      await run("Command set_zoom not allowed by ACL", { framed: true }),
    ).toEqual({ opened: [], failures: 2 });
  });
});
