(function () {
  if (window.top && window.top !== window) return;

  window.addEventListener("DOMContentLoaded", (_event) => {
    // Applies to every app.
    const globalContentCSS = `
    html::-webkit-scrollbar {
      display: none !important;
    }
  `;

    // Window drag strip shared by every immersive header.
    const dragBarCSS = `
    #pake-top-dom:active {
      cursor: grabbing;
      cursor: -webkit-grabbing;
    }

    #pake-top-dom {
      position: fixed;
      background: transparent;
      top: 0;
      width: 100%;
      height: 20px;
      cursor: grab;
      -webkit-app-region: drag;
      user-select: none;
      -webkit-user-select: none;
      z-index: 99999;
    }
  `;

    // Site tweaks only load on their own hosts (and subdomains), so a site
    // packaged by a user never inherits rules written for another app.
    // `content` applies on every platform; `immersive` only under the macOS
    // hidden title bar, where the traffic lights overlap the page.
    const siteStyles = [
      {
        hosts: ["chatgpt.com", "chat.openai.com"],
        immersive: `
        #app-shell-sidebar > div {
          padding-top: 24px;
        }
      `,
      },
      {
        hosts: ["grok.com"],
        immersive: `
        #grok-app-root [data-sidebar="sidebar"] {
          padding-top: 24px;
        }
      `,
      },
      {
        hosts: ["gemini.google.com"],
        immersive: `
        .side-nav-menu-button {
          margin-left: 76px !important;
        }
      `,
      },
      {
        hosts: ["notion.so", "notion.com"],
        immersive: `
        #notion-app .notion-sidebar,#notion-app .notion-topbar{
          padding-top: 20px;
          box-sizing: content-box;
        }
      `,
      },
      {
        hosts: ["excalidraw.com"],
        content: `
        html:not(.dark) body,
        .excalidraw.excalidraw-container {
          background-color: var(--default-bg-color, #fff);
        }
      `,
        immersive: `
        #root > .excalidraw-app> .excalidraw-container .App-menu.App-menu_top{
          margin-top: 15px;
        }
      `,
      },
      {
        hosts: ["youtube.com"],
        immersive: `
        #layout > ytmusic-nav-bar{
          padding-top: 20px;
        }

        ytd-masthead>#container.style-scope.ytd-masthead {
          padding-top: 12px;
        }

        #background.ytd-masthead {
          height: 68px;
        }
      `,
      },
      {
        hosts: ["xiaohongshu.com"],
        immersive: `
        #app > div.layout > div.header-container.showSearchBoxOrHeaderFixed > header > a {
          padding-top:10px;
        }

        #header-area .logoIcon .user-info{
          padding-top: 20px;
        }

        #global > div.header-container > .mask-paper {
          padding-top: 20px;
        }
      `,
      },
      {
        hosts: ["x.com", "twitter.com"],
        // macOS WKWebView desyncs sticky timeline headers when X combines
        // subpixel `top: -0.5px` with per-frame `backdrop-filter` blur (#1500).
        macContent: `
        [data-testid="primaryColumn"] > div > div:first-child,
        main header[data-page-header] {
          top: 0 !important;
          transform: translate3d(0, 0, 0);
          backface-visibility: hidden;
          -webkit-backface-visibility: hidden;
          will-change: transform;
          backdrop-filter: none !important;
          -webkit-backdrop-filter: none !important;
        }

        [data-testid="primaryColumn"] > div > div:first-child [style*="backdrop-filter"],
        main header[data-page-header] [style*="backdrop-filter"] {
          backdrop-filter: none !important;
          -webkit-backdrop-filter: none !important;
        }

        body[style*="rgb(255, 255, 255)"] [data-testid="primaryColumn"] > div > div:first-child,
        body[style*="rgb(255, 255, 255)"] main header[data-page-header] {
          background-color: rgb(255, 255, 255) !important;
        }

        body[style*="rgb(21, 32, 43)"] [data-testid="primaryColumn"] > div > div:first-child,
        body[style*="rgb(21, 32, 43)"] main header[data-page-header] {
          background-color: rgb(21, 32, 43) !important;
        }

        body[style*="rgb(0, 0, 0)"] [data-testid="primaryColumn"] > div > div:first-child,
        body[style*="rgb(0, 0, 0)"] main header[data-page-header] {
          background-color: rgb(0, 0, 0) !important;
        }
      `,
      },
    ];

    const hostname = window.location.hostname;
    const matchedSites = siteStyles.filter(({ hosts }) =>
      hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`)),
    );
    // An app whose extension restyles the site (`site_styles: false`, set by
    // the runtime builder) keeps only the window rules: the content tweaks
    // would fight the extension's own layout.
    const siteStylesOn = window["pakeConfig"]?.site_styles !== false;
    const siteCSS = (key) =>
      matchedSites.map((site) => site[key] || "").join("\n");

    const injectStyle = (css, id) => {
      if (typeof window.__PAKE_INJECT_STYLE__ === "function") {
        window.__PAKE_INJECT_STYLE__(css, id);
      } else {
        const styleElement = document.createElement("style");
        styleElement.id = id;
        styleElement.textContent = css;
        document.head.appendChild(styleElement);
      }
    };

    const isMac = /Mac/i.test(navigator.userAgent);
    injectStyle(
      globalContentCSS +
        (siteStylesOn
          ? siteCSS("content") + (isMac ? siteCSS("macContent") : "")
          : ""),
      "pake-content-style",
    );

    // Top spacing adapts to head-hiding scenarios
    if (hasImmersiveHeader(window["pakeConfig"])) {
      const topPaddingCSS = isMac
        ? siteCSS("immersive") + dragBarCSS
        : dragBarCSS;
      injectStyle(topPaddingCSS, "pake-top-padding-style");
    }
  });
})();
