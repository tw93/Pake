// Pake's own handle on the native side, for the injected scripts that follow.
//
// The app is built without Tauri's global API object: a site can see that
// object and some treat its presence as an unofficial client (DeepSeek showed
// "Abnormal usage environment" on every packaged app). This keeps what the
// capability allows a page to call anyway, `invoke`, the window commands and
// opening a link in the system browser, under Pake's name and in the shape
// the global API had, so the user's own code can be handed it under the old
// name.
(function () {
  if (window.__PAKE_NATIVE__) return;

  function internals() {
    return window.__TAURI_INTERNALS__;
  }

  function invoke(command, args, options) {
    const native = internals();
    if (!native || typeof native.invoke !== "function") {
      return Promise.reject(new Error("[Pake] native bridge unavailable"));
    }
    return native.invoke(command, args, options);
  }

  // A page on one of the site's other hosts has no IPC. These two requests go
  // to the native side as a new window it never builds (page_request.rs), so
  // links to other sites and zoom work there too. The token stays in here.
  const pageRequest =
    "https://native.pake.invalid/__PAKE_PAGE_REQUEST_TOKEN__/";
  const nativeOpen = window.open;
  const isTop = !window.top || window.top === window;

  function askNative(action, value) {
    if (!isTop || typeof nativeOpen !== "function") return false;
    nativeOpen.call(
      window,
      pageRequest + action + "?value=" + encodeURIComponent(value),
      "_blank",
    );
    return true;
  }

  function isDenied(error) {
    // Debug and release builds word an ACL rejection differently.
    return /\bnot allowed\b/.test(String(error));
  }

  function openExternal(url) {
    return invoke("plugin:opener|open_url", { url }).catch((error) => {
      if (isDenied(error) && askNative("open", url)) return;
      throw error;
    });
  }

  function setZoom(percent) {
    return invoke("set_zoom", { percent }).catch((error) => {
      if (isDenied(error) && askNative("zoom", percent)) return;
      throw error;
    });
  }

  // The commands and argument names Tauri's own window API sends.
  function windowCommand(name, value) {
    const native = internals();
    const label =
      native && native.metadata && native.metadata.currentWindow
        ? native.metadata.currentWindow.label
        : undefined;
    const args = { label };
    if (value !== undefined) args.value = value;
    return invoke("plugin:window|" + name, args);
  }

  const currentWindow = Object.freeze({
    close: () => windowCommand("close"),
    startDragging: () => windowCommand("start_dragging"),
    isFullscreen: () => windowCommand("is_fullscreen"),
    setFullscreen: (fullscreen) => windowCommand("set_fullscreen", fullscreen),
    toggleMaximize: () => windowCommand("toggle_maximize"),
    maximize: () => windowCommand("maximize"),
    minimize: () => windowCommand("minimize"),
    setResizable: (resizable) => windowCommand("set_resizable", resizable),
    theme: () => windowCommand("theme"),
  });

  Object.defineProperty(window, "__PAKE_NATIVE__", {
    value: Object.freeze({
      core: Object.freeze({ invoke, openExternal, setZoom }),
      window: Object.freeze({ getCurrentWindow: () => currentWindow }),
      shell: Object.freeze({
        open: (url, openWith) =>
          invoke("plugin:opener|open_url", { url, with: openWith }),
      }),
    }),
  });
})();
