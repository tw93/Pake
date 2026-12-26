import fs from "fs";
import path from "path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

// In the order window.rs injects them: link_policy.js defines getRootDomain.
function loadAuthHelpers() {
  const read = (name) =>
    fs.readFileSync(
      path.join(process.cwd(), "src-tauri/src/inject", name),
      "utf-8",
    );

  const context = {
    console,
    URL,
    window: {
      location: { href: "https://example.com/app" },
    },
  };

  context.globalThis = context;
  runInNewContext(read("link_policy.js") + "\n" + read("auth.js"), context);
  return context.window;
}

describe("auth SSO patterns", () => {
  const { isAuthLink, isAuthPopup } = loadAuthHelpers();

  it("matches enterprise SSO providers and endpoints", () => {
    expect(isAuthLink("https://mycompany.okta.com/app/sign-on")).toBe(true);
    expect(isAuthLink("https://acme.onelogin.com/login")).toBe(true);
    expect(
      isAuthLink("https://acme.cloudflareaccess.com/cdn-cgi/access/login/app"),
    ).toBe(true);
    expect(
      isAuthLink("https://api-1234abcd.duosecurity.com/frame/v4/auth"),
    ).toBe(true);
    expect(
      isAuthLink(
        "https://contoso.b2clogin.com/contoso.onmicrosoft.com/oauth2/v2.0/authorize",
      ),
    ).toBe(true);
    expect(isAuthLink("https://auth.pingone.com/env/as/authorize")).toBe(true);
    expect(
      isAuthLink("https://sso.pingidentity.com/as/authorization.oauth2"),
    ).toBe(true);
    expect(isAuthLink("https://idp.example.com/saml/acs")).toBe(true);
    expect(isAuthLink("https://idp.example.com/sso/redirect")).toBe(true);
    expect(isAuthLink("https://fs.example.com/adfs/ls/?wa=wsignin1.0")).toBe(
      true,
    );
  });

  it("still matches the original OAuth providers", () => {
    expect(isAuthLink("https://accounts.google.com/o/oauth2/auth")).toBe(true);
    expect(isAuthLink("https://login.microsoftonline.com/common")).toBe(true);
    expect(isAuthLink("https://login.live.com/oauth20_authorize.srf")).toBe(
      true,
    );
    expect(
      isAuthLink("https://login.windows.net/common/oauth2/authorize"),
    ).toBe(true);
  });

  it("does not flag ordinary application URLs", () => {
    expect(isAuthLink("https://example.com/dashboard")).toBe(false);
    expect(isAuthLink("https://example.com/reports/q3")).toBe(false);
  });

  it("does not flag ordinary pages that merely contain sso or saml in the path", () => {
    expect(isAuthLink("https://app.example.com/settings/sso/providers")).toBe(
      false,
    );
    expect(isAuthLink("https://app.example.com/docs/saml/overview")).toBe(
      false,
    );
  });

  it("does not flag a query string that carries an SSO URL", () => {
    expect(
      isAuthLink(
        "https://app.example.com/?next=https://idp.example.com/sso/saml",
      ),
    ).toBe(false);
  });

  it("does not flag look-alike provider suffix hosts", () => {
    expect(isAuthLink("https://okta.com.evil.test/app")).toBe(false);
    expect(isAuthLink("https://cloudflareaccess.com.evil.test/app")).toBe(
      false,
    );
    expect(isAuthLink("https://duosecurity.com.evil.test/frame")).toBe(false);
    expect(isAuthLink("https://www.duosecurity.com/pricing")).toBe(false);
    expect(isAuthLink("https://www.pingidentity.com/en.html")).toBe(false);
  });

  it("treats known auth window names as popups for blank or same-site URLs only", () => {
    expect(isAuthPopup("https://example.com/dashboard", "oauth2")).toBe(true);
    expect(isAuthPopup("about:blank", "AppleAuthentication")).toBe(true);
    expect(isAuthPopup("", "login")).toBe(true);
    expect(isAuthPopup("https://evil.example/phish", "login")).toBe(false);
    expect(isAuthPopup("https://evil.example/phish", "oauth2")).toBe(false);
    expect(
      isAuthPopup("https://accounts.google.com/o/oauth2/auth", "google-auth"),
    ).toBe(true);
  });

  it.each([
    "https://outside.example/track?next=https://service.example/login",
    "https://outside.example/track?next=https://accounts.google.com/o/oauth2/auth",
    "https://outside.example/article#/signin",
    "https://outside.example/login-tips",
    "https://outside.example/authorize-your-team",
    "https://accounts.google.com.evil.test/article",
    "https://notaccounts.google.com/article",
    "https://login.live.com.evil.test/article",
  ])(
    "does not infer authentication from ordinary external content: %s",
    (url) => {
      expect(isAuthLink(url)).toBe(false);
      expect(isAuthPopup(url, "_blank")).toBe(false);
    },
  );

  it.each([
    "https://slack.com/openid/connect/authorize?client_id=123",
    "https://identity.example/connect/authorize?client_id=pake&redirect_uri=https%3A%2F%2Fexample.com%2Fcallback",
    "https://tenant.auth0.com/u/login/identifier?returnTo=https%3A%2F%2Fapp.example.com%2Fhome",
    "https://www.amazon.com/ap/signin?openid.mode=checkid_setup&openid.return_to=https%3A%2F%2Fexample.com%2F",
    "https://example.com/tenant/oauth/authorize",
    "https://example.com/login?next=/dashboard",
    "https://example.com/signin/",
    "https://example.com/sign-in",
    "https://example.com/log-in?next=/home",
    "https://tenant.clerk.accounts.dev/sign-in?redirect_url=https%3A%2F%2Fexample.com%2Fapp",
    "https://example.com/oauth/authorize",
    "https://example.com/api/auth/signin/google",
    "https://accounts.google.co.uk/ServiceLogin",
    "https://github.com/login/oauth/authorize?client_id=1",
    "https://idp.example/saml/sso/login?SAMLRequest=abc&RelayState=1",
    "https://xyz.supabase.co/auth/v1/authorize?provider=github&code_challenge=x&code_challenge_method=s256",
    "https://fs.corp.test/adfs/ls/idpinitiatedsignon.aspx?loginToRp=urn:app",
    "https://idp.corp.test/adfs/ls/?wa=wsignin1.0&wreply=https%253A%252F%252Fapp.example.com%252F",
    "https://www.facebook.com/v18.0/dialog/oauth?app_id=1",
    "https://appleid.apple.com/auth/authorize",
  ])("preserves authentication endpoints: %s", (url) => {
    expect(isAuthLink(url)).toBe(true);
  });

  // Outlook opens every link in a mail through window.open with noopener; a
  // link to another site's sign-in page went on in the app (2026-11-23).
  it.each([
    "https://github.com/login",
    "https://identity.example/connect/authorize",
    "https://tenant.auth0.com/u/login/identifier",
    "https://www.amazon.com/ap/signin",
    "https://idp.corp.test/saml/sso",
    "https://www.okta.com/blog/",
    "https://okta.com/login",
    "https://www.onelogin.com/login",
    "https://appleid.apple.com/",
    "https://appleid.apple.com/account/manage",
    "https://www.facebook.com/dialog/share?app_id=1&href=https%3A%2F%2Fnews.test%2F",
    "https://service.example/auth/verify?token=abc",
    "https://service.example/login?next=/settings",
    "https://service.example/sign-in?next=/settings",
    "https://service.example/log-in",
    "https://tenant.clerk.accounts.dev/sign-in",
    "https://service.example/signin?email=reader%40example.org",
    "https://service.example/oauth/authorize?return=https%3A%2F%2Fother.example%2F",
  ])(
    "sends another site's sign-in page in a link to the browser: %s",
    (url) => {
      expect(isAuthLink(url)).toBe(false);
      expect(isAuthPopup(url, "_blank")).toBe(false);
    },
  );

  it("compares sites by the same root domain as the link policy", () => {
    const helpers = loadAuthHelpers();
    helpers.location.href = "https://app.example.co.uk/home";
    expect(helpers.isAuthLink("https://other.co.uk/login")).toBe(false);
    expect(helpers.isAuthLink("https://id.example.co.uk/login")).toBe(true);
  });

  it("counts the configured site as this site", () => {
    const helpers = loadAuthHelpers();
    helpers.location.href = "https://outlook.live.com/mail/0/";
    helpers.pakeConfig = { url: "https://outlook.live.com/" };
    expect(helpers.isAuthLink("https://account.live.com/auth/verify")).toBe(
      true,
    );
    expect(helpers.isAuthLink("https://github.com/login")).toBe(false);
    expect(
      helpers.isAuthLink(
        "https://idp.example/login?return_to=https%3A%2F%2Foutlook.live.com%2Fmail",
      ),
    ).toBe(true);
  });

  it("keeps Messenger verification checkpoints on facebook.com inside the app", () => {
    const messenger = loadAuthHelpers();
    messenger.location.href = "https://www.messenger.com/login/";
    messenger.pakeConfig = { url: "https://www.messenger.com/" };
    expect(
      messenger.isAuthLink(
        "https://www.facebook.com/checkpoint/start/?ip=1.2.3.4&cookie=abc",
      ),
    ).toBe(true);
    expect(
      messenger.isAuthLink(
        "https://m.facebook.com/two_step_verification/authentication/",
      ),
    ).toBe(true);
    expect(messenger.isAuthLink("https://www.facebook.com/login/")).toBe(true);
    expect(
      messenger.isAuthLink("https://www.facebook.com/recover/initiate/"),
    ).toBe(true);
    expect(
      messenger.isAuthPopup(
        "https://www.facebook.com/checkpoint/start/?ip=1.2.3.4",
        "_blank",
      ),
    ).toBe(true);
    // Ordinary Facebook pages shared in chat still open in the browser.
    expect(
      messenger.isAuthLink("https://www.facebook.com/some.page/posts/1"),
    ).toBe(false);
    expect(
      messenger.isAuthLink(
        "https://www.facebook.com/dialog/share?app_id=1&href=https%3A%2F%2Fnews.test%2F",
      ),
    ).toBe(false);
    expect(
      messenger.isAuthLink("https://facebook.com.evil.test/checkpoint/start/"),
    ).toBe(false);

    // Other apps (e.g. mail clients) must still open Facebook checkpoints externally.
    const outlook = loadAuthHelpers();
    outlook.location.href = "https://outlook.live.com/mail/0/";
    outlook.pakeConfig = { url: "https://outlook.live.com/" };
    expect(
      outlook.isAuthLink(
        "https://www.facebook.com/checkpoint/start/?ip=1.2.3.4&cookie=abc",
      ),
    ).toBe(false);
  });

  it("never treats a third-party subframe origin as the packaged app site", () => {
    const subframe = loadAuthHelpers();
    subframe.top = {};
    subframe.location.href = "https://ads.evil.example/frame";
    subframe.pakeConfig = { url: "https://example.com/app" };

    expect(
      subframe.isAuthPopup("https://phish.evil.example/any", "login"),
    ).toBe(false);
    expect(
      subframe.isAuthPopup("https://ads.evil.example/login", "_blank"),
    ).toBe(false);
    expect(subframe.isAuthLink("https://ads.evil.example/signin")).toBe(false);
    // Packaged site and real OAuth providers remain recognized inside subframes.
    expect(subframe.isAuthPopup("https://id.example.com/auth", "login")).toBe(
      true,
    );
    expect(
      subframe.isAuthPopup(
        "https://accounts.google.com/o/oauth2/auth",
        "google-auth",
      ),
    ).toBe(true);
  });
});
