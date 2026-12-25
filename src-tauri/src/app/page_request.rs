//! Two harmless requests a page without IPC may still make.
//!
//! IPC is granted to the packaged entry origin and its `www.` twin only, and
//! stays so (`PakeConfig::remote_capability`). A site's other hosts, such as
//! `app.example.com` after signing in on `example.com`, are denied every
//! command, so a link to another site did nothing there and neither did zoom.
//!
//! When the command is refused, `bridge.js` asks for a new window at an address
//! under a reserved host, carrying a token that is new on every launch and lives
//! only in the script's closure. The new-window handler answers it here and
//! builds no window. What can be asked is the whole of [`PageRequest`]; every
//! argument is checked again on this side.

use std::hash::{BuildHasher, Hasher};
use std::sync::OnceLock;
use tauri::Url;

/// `.invalid` never resolves (RFC 2606), so an unanswered request loads nothing.
const HOST: &str = "native.pake.invalid";
/// Replaced in `bridge.js` before it is injected.
const TOKEN_PLACEHOLDER: &str = "__PAKE_PAGE_REQUEST_TOKEN__";

#[derive(Debug, PartialEq)]
pub enum PageRequest {
    OpenExternal(String),
    Zoom(f64),
}

fn token() -> &'static str {
    static TOKEN: OnceLock<String> = OnceLock::new();
    TOKEN.get_or_init(|| {
        // Each RandomState is seeded from the system's random source.
        (0..2)
            .map(|_| {
                let hasher = std::collections::hash_map::RandomState::new().build_hasher();
                format!("{:016x}", hasher.finish())
            })
            .collect()
    })
}

pub fn bridge_script() -> String {
    include_str!("../inject/bridge.js").replace(TOKEN_PLACEHOLDER, token())
}

/// Whether an address is one of these requests, understood or not: none of them
/// may ever become a window.
pub fn is_page_request(url: &Url) -> bool {
    url.host_str() == Some(HOST)
}

pub fn parse(url: &Url) -> Option<PageRequest> {
    parse_with(url, token())
}

fn parse_with(url: &Url, token: &str) -> Option<PageRequest> {
    if url.scheme() != "https" || !is_page_request(url) {
        return None;
    }
    let mut path = url.path_segments()?;
    if path.next()? != token {
        return None;
    }
    let action = path.next()?;
    let value = url
        .query_pairs()
        .find(|(key, _)| key == "value")
        .map(|(_, value)| value.into_owned())?;
    match action {
        "open" => {
            let target = Url::parse(&value).ok()?;
            matches!(target.scheme(), "http" | "https" | "mailto" | "tel")
                .then(|| PageRequest::OpenExternal(target.into()))
        }
        "zoom" => value
            .parse::<f64>()
            .ok()
            .filter(|percent| percent.is_finite())
            .map(PageRequest::Zoom),
        _ => None,
    }
}

pub fn answer(app: &tauri::AppHandle, label: &str, url: &Url) {
    use tauri::Manager;
    use tauri_plugin_opener::OpenerExt;

    match parse(url) {
        Some(PageRequest::OpenExternal(target)) => {
            if let Err(error) = app.opener().open_url(target, None::<&str>) {
                eprintln!("[Pake] Failed to open a link in the browser: {error}");
            }
        }
        Some(PageRequest::Zoom(percent)) => {
            // Off the web view's own new-window callback, which still holds it.
            let app = app.clone();
            let label = label.to_string();
            tauri::async_runtime::spawn(async move {
                if let Some(window) = app.get_webview_window(&label) {
                    if let Err(error) = crate::app::invoke::set_zoom(window, percent) {
                        eprintln!("[Pake] {error}");
                    }
                }
            });
        }
        None => eprintln!("[Pake] Ignored a malformed page request"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(path: &str) -> Option<PageRequest> {
        parse_with(
            &Url::parse(&format!("https://{HOST}/{path}")).unwrap(),
            "t0k",
        )
    }

    #[test]
    fn a_page_request_opens_links_and_zooms_and_nothing_else() {
        assert_eq!(
            ask("t0k/open?value=https%3A%2F%2Foutside.example%2Fa%3Fb%3D1%26c%3D2"),
            Some(PageRequest::OpenExternal(
                "https://outside.example/a?b=1&c=2".into()
            ))
        );
        assert_eq!(
            ask("t0k/open?value=mailto%3Aa%40b.example"),
            Some(PageRequest::OpenExternal("mailto:a@b.example".into()))
        );
        assert_eq!(ask("t0k/zoom?value=110"), Some(PageRequest::Zoom(110.0)));
        for path in [
            "t0k/open?value=file%3A%2F%2F%2Fetc%2Fpasswd",
            "t0k/open?value=javascript%3Aalert(1)",
            "t0k/open?value=smb%3A%2F%2Fhost%2Fshare",
            "t0k/open",
            "t0k/zoom?value=NaN",
            "t0k/zoom?value=inf",
            "t0k/zoom?value=big",
            "t0k/download?value=https%3A%2F%2Foutside.example",
            "other/open?value=https%3A%2F%2Foutside.example",
            "/open?value=https%3A%2F%2Foutside.example",
        ] {
            assert_eq!(ask(path), None, "{path}");
        }
    }

    #[test]
    fn a_page_request_is_recognised_by_its_exact_host() {
        for (address, expected) in [
            ("https://native.pake.invalid/x/open", true),
            ("http://native.pake.invalid/x/open", true),
            ("https://native.pake.invalid.example.com/x/open", false),
            ("https://example.com/?native.pake.invalid", false),
        ] {
            assert_eq!(is_page_request(&Url::parse(address).unwrap()), expected);
        }
    }

    #[test]
    fn the_token_is_long_and_only_in_the_injected_script() {
        assert_eq!(token().len(), 32);
        assert!(token().chars().all(|c| c.is_ascii_hexdigit()));
        let script = bridge_script();
        assert!(!script.contains(TOKEN_PLACEHOLDER));
        assert_eq!(script.matches(token()).count(), 1);
    }
}
