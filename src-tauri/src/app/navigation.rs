//! Cross-platform webview navigation that does not depend on page JS.
//! Blank error shells have no JS context, so `eval("history.back()")` and
//! `location.reload()` are dead exactly when the user is stuck.

use crate::app::window::{MultiWindowState, POPUP_WINDOW_LABEL_PREFIX};
use tauri::{Manager, WebviewWindow};

/// Reload the current document via the native webview API.
pub fn reload_window(window: &WebviewWindow) {
    if let Err(error) = window.reload() {
        eprintln!("[Pake] Failed to reload webview: {error}");
    }
}

/// Resolve the app's real home URL from its window config. Split out from
/// `home_url` so the mapping can be unit-tested without an AppHandle.
pub fn resolve_home_url(url_type: &str, url: &str) -> Option<tauri::Url> {
    match url_type {
        // A web app's configured url is already absolute.
        "web" => tauri::Url::parse(url).ok(),
        // A local-file app's url is only a basename; Tauri serves bundled assets
        // from tauri://localhost on macOS/Linux and http://tauri.localhost on Windows.
        // Resolving it against the currently loaded remote origin (as the old eval path did)
        // would point at the wrong server.
        "local" => {
            #[cfg(windows)]
            let base = "http://tauri.localhost";
            #[cfg(not(windows))]
            let base = "tauri://localhost";
            let entry = crate::app::local_site::entry_path(url);
            tauri::Url::parse(&format!("{base}/{}", entry.to_string_lossy())).ok()
        }
        _ => None,
    }
}

pub fn home_url(app: &tauri::AppHandle) -> Option<tauri::Url> {
    let state = app.try_state::<MultiWindowState>()?;
    let window_config = state.pake_config.windows.first()?;
    resolve_home_url(&window_config.url_type, &window_config.url)
}

/// A window a page opened, such as a sign-in popup, is not the app's: going
/// home there would throw the sign-in away. Every way home (the macOS menu's
/// Cmd+Shift+H, Ctrl+Shift+H on Windows and Linux, the IPC command) ends in
/// `navigate_home`, so it is checked here once.
pub fn goes_home(label: &str) -> bool {
    !label.starts_with(POPUP_WINDOW_LABEL_PREFIX)
}

/// Navigate the webview to the packaged home URL. Native navigation works
/// from a blank error page, where eval cannot run, and sends a local-file app
/// to its bundled asset instead of a path on the current origin.
pub fn navigate_home(window: &WebviewWindow) {
    if !goes_home(window.label()) {
        return;
    }
    match home_url(window.app_handle()) {
        Some(url) => {
            if let Err(error) = window.navigate(url) {
                eprintln!("[Pake] Failed to navigate to home URL: {error}");
            }
        }
        None => {
            let _ = window.eval("window.location.href = window.pakeConfig.url");
        }
    }
}

/// Parse user-entered text for the in-app "Open URL..." flow.
/// Accepts only `http://` and `https://` targets; bare `host[:port][/path]`
/// input defaults to `https://`. Explicitly rejects `javascript:`, `file:`,
/// `tauri:`, `data:`, and other non-web schemes.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
pub fn parse_open_url(input: &str) -> Option<tauri::Url> {
    let trimmed = input.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_whitespace) {
        return None;
    }

    if trimmed.contains("://") {
        let url = tauri::Url::parse(trimmed).ok()?;
        return (matches!(url.scheme(), "http" | "https") && url.host_str().is_some())
            .then_some(url);
    }

    // Reject explicit non-http schemes without `://` such as `javascript:alert(1)`,
    // `file:/etc/passwd`, or `data:text/html,hi`, while allowing `localhost:3000`
    // and `[::1]:8080`.
    let authority_end = trimmed.find(['/', '?', '#']).unwrap_or(trimmed.len());
    let authority = &trimmed[..authority_end];
    if !authority.starts_with('[') {
        if let Some((_, after_colon)) = authority.split_once(':') {
            if after_colon.is_empty() || !after_colon.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
        }
    }

    let url = tauri::Url::parse(&format!("https://{trimmed}")).ok()?;
    let host = url.host_str()?;
    let looks_like_host =
        host.eq_ignore_ascii_case("localhost") || host.contains('.') || host.starts_with('[');
    looks_like_host.then_some(url)
}

#[cfg(any(target_os = "macos", test))]
fn open_url_dialog_text(
    language: crate::util::UiLanguage,
) -> (&'static str, &'static str, &'static str, &'static str) {
    use crate::util::UiLanguage;
    match language {
        UiLanguage::English => (
            "Open URL",
            "Paste an http:// or https:// link (such as an email sign-in link) to open it in this app window.",
            "Open",
            "Cancel",
        ),
        UiLanguage::SimplifiedChinese => (
            "前往网址",
            "粘贴 http:// 或 https:// 链接（例如邮件里的登录链接），将在当前应用窗口内打开。",
            "打开",
            "取消",
        ),
        UiLanguage::TraditionalChinese => (
            "前往網址",
            "貼上 http:// 或 https:// 連結（例如郵件中的登入連結），將在目前應用程式視窗內開啟。",
            "開啟",
            "取消",
        ),
        UiLanguage::German => (
            "Adresse öffnen",
            "Fügen Sie einen http://- oder https://-Link (z. B. einen Anmeldelink aus einer E-Mail) ein, um ihn in diesem App-Fenster zu öffnen.",
            "Öffnen",
            "Abbrechen",
        ),
        UiLanguage::French => (
            "Ouvrir une adresse",
            "Collez un lien http:// ou https:// (par exemple un lien de connexion reçu par e-mail) pour l'ouvrir dans cette fenêtre.",
            "Ouvrir",
            "Annuler",
        ),
    }
}

/// Show a native sheet prompting for an `http(s)://` URL and navigate `window`
/// directly via the native WebView API (useful for pasting email magic links
/// or opening deep URLs without enabling DevTools).
#[cfg(target_os = "macos")]
pub fn prompt_open_url(window: &WebviewWindow) {
    use block2::RcBlock;
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, MainThreadMarker};
    use objc2_app_kit::{NSAlert, NSAlertFirstButtonReturn, NSTextField};
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
    use std::cell::Cell;

    if !goes_home(window.label()) {
        return;
    }

    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };

    let (title, message, accept, cancel) = open_url_dialog_text(crate::util::UiLanguage::system());
    let alert = NSAlert::new(mtm);
    alert.setMessageText(&NSString::from_str(title));
    alert.setInformativeText(&NSString::from_str(message));

    let field = NSTextField::initWithFrame(
        mtm.alloc(),
        NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(340.0, 24.0)),
    );
    field.setPlaceholderString(Some(&NSString::from_str("https://")));
    field.setUsesSingleLineMode(true);
    alert.setAccessoryView(Some(&field));

    alert.addButtonWithTitle(&NSString::from_str(accept));
    let cancel_btn = alert.addButtonWithTitle(&NSString::from_str(cancel));
    cancel_btn.setKeyEquivalent(&NSString::from_str("\u{1b}"));

    alert.layout();
    alert.window().makeFirstResponder(Some(&field));

    let target_window = window.clone();
    let finish = Cell::new(Some(move |raw: String| {
        if let Some(url) = parse_open_url(&raw) {
            if let Err(error) = target_window.navigate(url) {
                eprintln!("[Pake] Failed to navigate to entered URL: {error}");
            }
        }
    }));
    let shown = alert.clone();
    let answer = RcBlock::new(move |response: isize| {
        let _ = &shown;
        let Some(finish) = finish.take() else {
            return;
        };
        if response == NSAlertFirstButtonReturn {
            finish(field.stringValue().to_string());
        }
    });

    let ns_window = window
        .ns_window()
        .ok()
        .map(|ptr| ptr as *mut AnyObject)
        .unwrap_or(std::ptr::null_mut());
    if ns_window.is_null() {
        let response = alert.runModal();
        answer.call((response,));
        return;
    }

    unsafe {
        let _: () =
            msg_send![&*alert, beginSheetModalForWindow: ns_window, completionHandler: &*answer];
    }
}

/// Step the webview history without requiring a live page JS context.
pub fn history_step(window: &WebviewWindow, back: bool) {
    let stepped = window.with_webview(move |webview| {
        history_step_platform(&webview, back);
    });

    if stepped.is_err() {
        // Last resort when with_webview is unavailable (rare). Still fails on
        // blank error shells, but preserves SPA history when the page is live.
        let script = if back {
            "window.history.back()"
        } else {
            "window.history.forward()"
        };
        if let Err(error) = window.eval(script) {
            eprintln!("[Pake] Failed to step webview history: {error}");
        }
    }
}

/// Apply the password-save prompt setting, including explicit opt-out.
///
/// This deliberately configures the app's own WebView2 profile; it does not
/// access or share credentials with a Microsoft Edge profile.
#[cfg(windows)]
pub fn set_password_autosave(webview: &tauri::webview::PlatformWebview, enabled: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings4;
    use windows_core::Interface;

    let controller = webview.controller();
    let result = unsafe {
        controller
            .CoreWebView2()
            .and_then(|core| core.Settings())
            .and_then(|settings| settings.cast::<ICoreWebView2Settings4>())
            .and_then(|settings| settings.SetIsPasswordAutosaveEnabled(enabled))
    };

    if let Err(error) = result {
        eprintln!("[Pake] Failed to configure WebView2 password autosave: {error}");
    }
}

/// Let a two-finger horizontal trackpad swipe step history, as in Safari.
///
/// WKWebView leaves `allowsBackForwardNavigationGestures` off, and Tauri does
/// not expose Wry's builder switch, so set it on the native view directly.
#[cfg(target_os = "macos")]
pub fn enable_back_forward_gestures(webview: &tauri::webview::PlatformWebview) {
    use objc2::msg_send;
    use objc2::runtime::{AnyObject, Bool};

    let ptr = webview.inner() as *mut AnyObject;
    if ptr.is_null() {
        eprintln!("[Pake] Failed to access WKWebView for history swipe gestures");
        return;
    }
    unsafe {
        let _: () = msg_send![ptr, setAllowsBackForwardNavigationGestures: Bool::YES];
    }
}

#[cfg(target_os = "macos")]
fn history_step_platform(webview: &tauri::webview::PlatformWebview, back: bool) {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;

    let ptr = webview.inner() as *mut AnyObject;
    if ptr.is_null() {
        return;
    }
    unsafe {
        if back {
            let _: *mut AnyObject = msg_send![ptr, goBack];
        } else {
            let _: *mut AnyObject = msg_send![ptr, goForward];
        }
    }
}

#[cfg(target_os = "linux")]
fn history_step_platform(webview: &tauri::webview::PlatformWebview, back: bool) {
    use webkit2gtk::WebViewExt;

    let gtk_webview = webview.inner();
    if back {
        gtk_webview.go_back();
    } else {
        gtk_webview.go_forward();
    }
}

#[cfg(windows)]
fn history_step_platform(webview: &tauri::webview::PlatformWebview, back: bool) {
    let controller = webview.controller();
    unsafe {
        // ICoreWebView2Controller::CoreWebView2 returns the underlying browser.
        let Ok(core) = controller.CoreWebView2() else {
            return;
        };
        if back {
            let _ = core.GoBack();
        } else {
            let _ = core.GoForward();
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
fn history_step_platform(_webview: &tauri::webview::PlatformWebview, _back: bool) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn home_url_resolution() {
        assert_eq!(
            resolve_home_url("web", "https://github.com").map(|u| u.to_string()),
            Some("https://github.com/".to_string())
        );
        #[cfg(not(windows))]
        assert_eq!(
            resolve_home_url("local", "launcher.html").map(|u| u.to_string()),
            Some("tauri://localhost/launcher.html".to_string())
        );
        #[cfg(windows)]
        assert_eq!(
            resolve_home_url("local", "launcher.html").map(|u| u.to_string()),
            Some("http://tauri.localhost/launcher.html".to_string())
        );
        assert!(resolve_home_url("bogus", "whatever").is_none());
    }

    #[test]
    fn a_window_the_page_opened_never_goes_home() {
        assert!(goes_home("pake"));
        assert!(goes_home("pake-2"), "a Cmd+N clone is the app's own window");
        assert!(!goes_home("pake-popup-3"), "a sign-in popup keeps its page");
    }

    #[test]
    fn a_local_home_keeps_hash_question_and_percent_in_the_file_name() {
        #[cfg(not(windows))]
        let base = "tauri://localhost";
        #[cfg(windows)]
        let base = "http://tauri.localhost";
        let url = resolve_home_url("local", "chart #1?100%.html").unwrap();
        assert_eq!(url.as_str(), format!("{base}/chart%20%231%3F100%25.html"));
        assert_eq!(url.fragment(), None);
        assert_eq!(url.query(), None);
    }

    #[test]
    fn a_home_url_with_a_path_keeps_it() {
        assert_eq!(
            resolve_home_url("web", "https://example.com/app/").map(|u| u.to_string()),
            Some("https://example.com/app/".to_string())
        );
    }

    #[test]
    fn parse_open_url_accepts_web_urls_and_rejects_unsafe_schemes() {
        assert_eq!(
            parse_open_url("  https://app.example.com/auth/magic?token=abc  ")
                .map(|u| u.to_string()),
            Some("https://app.example.com/auth/magic?token=abc".to_string())
        );
        assert_eq!(
            parse_open_url("http://localhost:3000/callback").map(|u| u.to_string()),
            Some("http://localhost:3000/callback".to_string())
        );
        assert_eq!(
            parse_open_url("example.com/login?code=1").map(|u| u.to_string()),
            Some("https://example.com/login?code=1".to_string())
        );
        assert_eq!(
            parse_open_url("localhost:8080/auth").map(|u| u.to_string()),
            Some("https://localhost:8080/auth".to_string())
        );
        for rejected in [
            "",
            "   ",
            "hello",
            "not a url",
            "javascript:alert(1)",
            "JAVASCRIPT:alert(1)",
            "file:///etc/passwd",
            "file:/etc/passwd",
            "tauri://localhost/index.html",
            "data:text/html,<h1>hi</h1>",
            "about:blank",
            "ftp://example.com/file",
        ] {
            assert_eq!(parse_open_url(rejected), None, "should reject {rejected:?}");
        }
    }

    #[test]
    fn open_url_dialog_copy_covers_every_language() {
        for language in crate::util::UiLanguage::all() {
            let (title, message, accept, cancel) = open_url_dialog_text(language);
            assert!(!title.is_empty());
            assert!(!message.is_empty());
            assert!(!accept.is_empty());
            assert!(!cancel.is_empty());
            assert_ne!(accept, cancel);
        }
    }
}
