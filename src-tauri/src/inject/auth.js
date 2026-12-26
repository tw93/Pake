// OAuth and Authentication Logic
// link_policy.js runs first in every frame and defines getRootDomain.

// Check if URL matches OAuth/authentication patterns
function matchesAuthUrl(url, baseUrl = window.location.href) {
  // A sign-in path on this site is this site's sign-in. On another site it is
  // one only when the request says so: an OAuth, OpenID, SAML or WS-Federation
  // parameter, or a return address on this site. A link in a mail or a post to
  // another site's /login, /auth/verify or /signin page carries neither and
  // opens in the browser like any other link (Outlook, 2026-11-23). The
  // helpers stay inside this function so a page never sees or replaces them.
  const signInParams = [
    "client_id",
    "redirect_uri",
    "response_type",
    "code_challenge",
    "samlrequest",
    "samlresponse",
    "relaystate",
    "wtrealm",
    "wreply",
    "logintorp",
    "openid.mode",
    "openid.return_to",
  ];
  const safeDecode = (value) => {
    try {
      return decodeURIComponent(value);
    } catch (e) {
      return value;
    }
  };
  const asAddress = (value) => {
    for (const text of [value, safeDecode(value)]) {
      try {
        const address = new URL(text);
        if (/^https?:$/.test(address.protocol)) return address;
      } catch (e) {
        // Not an address.
      }
    }
    return null;
  };
  const isSubframe = () => {
    try {
      return Boolean(window.top && window !== window.top);
    } catch (e) {
      return true;
    }
  };
  const siteRoots = () => {
    const sites = new Set();
    const candidates = isSubframe()
      ? [window.pakeConfig?.url]
      : [baseUrl, window.pakeConfig?.url];
    for (const address of candidates) {
      try {
        if (address) sites.add(getRootDomain(new URL(address).hostname));
      } catch (e) {
        // An unreadable address names no site.
      }
    }
    return sites;
  };
  const signsInToThisSite = (target) => {
    const sites = siteRoots();
    if (sites.has(getRootDomain(target.hostname))) return true;
    for (const [key, value] of target.searchParams) {
      if (signInParams.includes(key.toLowerCase())) return true;
      const address = asAddress(value);
      if (address && sites.has(getRootDomain(address.hostname))) return true;
    }
    return false;
  };

  try {
    const urlObj = new URL(url, baseUrl);
    const hostname = urlObj.hostname.toLowerCase();
    const pathname = urlObj.pathname.toLowerCase();
    // Host patterns never inspect user-controlled query strings or fragments.
    const oauthHostPatterns = [
      /^accounts\.google\.(?:com|[a-z]{2}|com\.[a-z]{2}|co\.[a-z]{2})$/,
      /^login\.microsoftonline\.com$/,
      /^login\.live\.com$/,
      /^login\.windows\.net$/,
    ];
    // Match complete path segments, including nested identity-provider routes.
    // /login-tips is content; /tenant/login remains an authentication endpoint.
    const oauthPathPatterns = [
      /\/(?:oauth2?|auth|authorize|signin|sign-in|login|log-in|servicelogin)(?:\/|$)/,
    ];
    // Messenger verifies logins through facebook.com/checkpoint and
    // two-step endpoints whose single-use session only exists in this webview.
    const sites = siteRoots();
    const isMetaCheckpoint =
      (sites.has("messenger.com") || sites.has("facebook.com")) &&
      /^(?:(?:www|m|mbasic)\.)?facebook\.com$/.test(hostname) &&
      /^\/(?:checkpoint|two_step_verification|login|recover)(?:\/|$)/.test(
        pathname,
      );
    // Apple's and Facebook's sign-in live under one path on hosts that also
    // serve account pages and share dialogs, which mails link to.
    const providerEndpoint =
      (hostname === "appleid.apple.com" && /^\/auth(?:\/|$)/.test(pathname)) ||
      (/^(?:www\.)?facebook\.com$/.test(hostname) &&
        /^\/(?:[^/]+\/)?dialog\/oauth(?:\/|$)/.test(pathname)) ||
      isMetaCheckpoint;

    // Enterprise SSO. Match identity providers on the host, and SAML/SSO/ADFS on
    // the pathname with endpoint-shaped patterns only, so ordinary pages such as
    // /settings/sso/providers (or a query string carrying an SSO URL) are not
    // misread as authentication.
    // A tenant's own subdomain, never the vendors' own websites.
    const enterpriseHostPatterns = [
      /^(?!www\.)[a-z0-9-]+\.okta\.com$/,
      /^(?!www\.)[a-z0-9-]+\.onelogin\.com$/,
      /^(?!www\.)[a-z0-9-]+\.cloudflareaccess\.com$/,
      /^(?!www\.)[a-z0-9-]+\.duosecurity\.com$/,
      /^(?!www\.)[a-z0-9-]+\.b2clogin\.com$/,
      /^auth\.pingone\.(?:com|eu|asia|ca|com\.au)$/,
      /^(?!www\.)[a-z0-9-]+\.pingidentity\.com$/,
    ];
    const enterprisePathPatterns = [
      /\/saml2?\/(sso|acs|login|metadata|consume|redirect|callback|continue)/,
      /\/sso\/(saml|oidc|oauth|login|authorize|redirect|callback|acs|start|continue|metadata)/,
      /\/adfs\/ls\b/,
    ];

    const providerHost =
      oauthHostPatterns.some((pattern) => pattern.test(hostname)) ||
      providerEndpoint ||
      enterpriseHostPatterns.some((pattern) => pattern.test(hostname));
    const signInPath =
      oauthPathPatterns.some((pattern) => pattern.test(pathname)) ||
      enterprisePathPatterns.some((pattern) => pattern.test(pathname));

    const isMatch = providerHost || (signInPath && signsInToThisSite(urlObj));

    if (isMatch) {
      console.log("[Pake] OAuth URL detected:", url);
    }

    return isMatch;
  } catch (e) {
    return false;
  }
}

// Check if URL is an OAuth/authentication link
function isAuthLink(url) {
  return matchesAuthUrl(url);
}

// Check if this is an OAuth/authentication popup
function isAuthPopup(url, name, baseUrl = window.location.href) {
  // Known authentication window names only apply to blank two-stage popups or
  // pages on this site; a concrete foreign URL must still look like sign-in so
  // a link cannot open an arbitrary page in an app window by naming it "login".
  const authWindowNames = [
    "AppleAuthentication",
    "oauth2",
    "oauth",
    "google-auth",
    "auth-popup",
    "signin",
    "login",
  ];

  if (authWindowNames.includes(name)) {
    const raw = typeof url === "string" ? url.trim() : "";
    if (!raw || raw.toLowerCase() === "about:blank") {
      return true;
    }
    try {
      let isSubframe = false;
      try {
        isSubframe = Boolean(window.top && window !== window.top);
      } catch (e) {
        isSubframe = true;
      }
      const candidates = isSubframe
        ? [window.pakeConfig?.url]
        : [baseUrl, window.pakeConfig?.url];
      const targetRoot = getRootDomain(new URL(raw, baseUrl).hostname);
      for (const address of candidates) {
        if (!address) continue;
        try {
          if (getRootDomain(new URL(address).hostname) === targetRoot) {
            return true;
          }
        } catch (e) {
          // Ignore malformed configured URL.
        }
      }
    } catch (e) {
      // Fall through to matchesAuthUrl.
    }
  }

  return matchesAuthUrl(url, baseUrl);
}

// Export functions to global scope
window.matchesAuthUrl = matchesAuthUrl;
window.isAuthLink = isAuthLink;
window.isAuthPopup = isAuthPopup;
