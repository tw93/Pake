// Lightweight in-page toast used by Rust `show_toast` (download status, etc).
// Kept tiny and always loaded so the Rust side can rely on `window.pakeToast`.
(function () {
  if (window.top && window.top !== window) return;

  document.addEventListener("DOMContentLoaded", () => {
    let stack;

    // `action` names a Pake command a click on the toast runs (showing a finished
    // download in the file manager); such a toast stays twice as long.
    function pakeToast(msg, action) {
      if (!document.body) return;
      // Notices stack in one corner list, so a second never covers the first.
      if (!stack?.isConnected) {
        stack = document.createElement("div");
        stack.setAttribute("role", "status");
        stack.style.cssText =
          "all:initial;position:fixed;right:24px;bottom:24px;z-index:2147483647;display:flex;flex-direction:column;align-items:flex-end;gap:8px;max-width:min(420px,calc(100vw - 48px));pointer-events:none;";
        document.body.appendChild(stack);
      }
      const m = document.createElement("div");
      m.textContent = msg;
      m.style.cssText =
        'box-sizing:border-box;padding:8px 14px;border-radius:10px;background:rgba(28,28,30,.94);color:#fff;font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.18);overflow-wrap:anywhere;pointer-events:auto;';
      if (action) {
        m.style.cursor = "pointer";
        m.addEventListener("click", function () {
          const invoke = window.__PAKE_NATIVE__?.core?.invoke;
          if (invoke) invoke(action).catch(function () {});
        });
      }
      stack.appendChild(m);
      setTimeout(
        function () {
          const d = 0.5;
          m.style.transition =
            "transform " + d + "s ease-in, opacity " + d + "s ease-in";
          m.style.opacity = "0";
          setTimeout(function () {
            m.remove();
            if (!stack.childElementCount) stack.remove();
          }, d * 1000);
        },
        action ? 6000 : 3000,
      );
    }

    window.pakeToast = pakeToast;
  });
})();
