//! Camera and microphone requests in a macOS app.
//!
//! macOS asks once for the whole app, and Wry then grants every page's request
//! without a word when no handler is set, so once a person allowed the camera
//! for a meeting, any site the app moved to, and any frame of another site in
//! it, had the camera and microphone too. Wry's own handler is told only which
//! device is wanted, not who asks, so the delegate method is replaced here, on
//! the class `script_dialogs.rs` adds its panels to.
//!
//! The packaged site keeps the direct answer. A page or frame of any other site
//! gets the question WebKit asks in Safari, once per page load.

use block2::Block;
use objc2::ffi::class_replaceMethod;
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{msg_send, sel};
use objc2_foundation::NSString;
use std::ffi::CStr;
use std::sync::OnceLock;

const PROMPT: isize = 0;
const GRANT: isize = 1;

/// `void (id webView, WKSecurityOrigin *origin, WKFrameInfo *frame,
/// WKMediaCaptureType type, block)`.
const MEDIA_CAPTURE_TYPES: &CStr = c"v@:@@@q@?";

/// The packaged site's host. A process hosts exactly one app.
static SITE: OnceLock<String> = OnceLock::new();

/// Whether `host` belongs to the packaged site: the same host, or another host
/// under the same registrable domain.
fn same_site(site: &str, host: &str) -> bool {
    if site.is_empty() || host.is_empty() {
        return false;
    }
    if site.eq_ignore_ascii_case(host) {
        return true;
    }
    let is_address = |value: &str| {
        value
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .is_ok()
    };
    if is_address(site) || is_address(host) {
        return false;
    }
    let (site, host) = (site.to_ascii_lowercase(), host.to_ascii_lowercase());
    match (psl::domain(site.as_bytes()), psl::domain(host.as_bytes())) {
        (Some(site), Some(host)) => site.as_bytes() == host.as_bytes(),
        _ => false,
    }
}

/// Both the page and the frame that asks must be the packaged site's.
fn decision(site: &str, page: &str, frame: &str) -> isize {
    if same_site(site, page) && same_site(site, frame) {
        GRANT
    } else {
        PROMPT
    }
}

/// # Safety
/// `origin` is null or a live `WKSecurityOrigin`.
unsafe fn origin_host(origin: *mut AnyObject) -> String {
    if origin.is_null() {
        return String::new();
    }
    let host: *mut NSString = msg_send![origin, host];
    host.as_ref().map(ToString::to_string).unwrap_or_default()
}

extern "C" fn request_media_capture(
    _this: &AnyObject,
    _cmd: Sel,
    _webview: *mut AnyObject,
    origin: *mut AnyObject,
    frame: *mut AnyObject,
    _kind: isize,
    handler: *mut Block<dyn Fn(isize)>,
) {
    // SAFETY: WebKit calls this on the main thread with live objects and a
    // handler it expects back exactly once.
    unsafe {
        let Some(handler) = handler.as_ref() else {
            return;
        };
        let frame_origin: *mut AnyObject = if frame.is_null() {
            std::ptr::null_mut()
        } else {
            msg_send![frame, securityOrigin]
        };
        let site = SITE.get().map(String::as_str).unwrap_or_default();
        handler.call((decision(
            site,
            &origin_host(origin),
            &origin_host(frame_origin),
        ),));
    }
}

/// Answer this webview's camera and microphone requests by who asks.
/// Idempotent: later webviews share the delegate's class.
pub fn install(webview: &tauri::webview::PlatformWebview, site: &str) {
    let _ = SITE.set(site.to_string());
    let view = webview.inner() as *mut AnyObject;
    if view.is_null() {
        eprintln!("[Pake] Failed to access WKWebView for its camera requests");
        return;
    }
    let selector =
        sel!(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:);
    // SAFETY: Tauri runs this on the main thread with the live WKWebView, and
    // the implementation matches the encoding above.
    unsafe {
        let delegate: *mut AnyObject = msg_send![view, UIDelegate];
        if delegate.is_null() {
            eprintln!("[Pake] The WKWebView has no UI delegate for its camera requests");
            return;
        }
        let class: *const AnyClass = msg_send![delegate, class];
        // Without Wry's method WebKit asks by itself, which is the safe answer.
        if (*class).instance_method(selector).is_none() {
            return;
        }
        let imp: Imp = std::mem::transmute::<
            extern "C" fn(
                &AnyObject,
                Sel,
                *mut AnyObject,
                *mut AnyObject,
                *mut AnyObject,
                isize,
                *mut Block<dyn Fn(isize)>,
            ),
            Imp,
        >(request_media_capture);
        class_replaceMethod(
            class as *mut AnyClass,
            selector,
            imp,
            MEDIA_CAPTURE_TYPES.as_ptr(),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_packaged_site_gets_the_camera_without_a_question() {
        for (site, page, frame, expected) in [
            (
                "meet.google.com",
                "meet.google.com",
                "meet.google.com",
                GRANT,
            ),
            ("example.com", "app.example.com", "app.example.com", GRANT),
            ("localhost", "localhost", "localhost", GRANT),
            // The app moved to another site, or a frame of another site asks.
            ("meet.google.com", "evil.example", "evil.example", PROMPT),
            ("meet.google.com", "meet.google.com", "ads.example", PROMPT),
            ("meet.google.com", "evil.example", "meet.google.com", PROMPT),
            // Two people's sites under one public suffix are two sites.
            ("a.github.io", "b.github.io", "b.github.io", PROMPT),
            ("10.0.0.1", "11.0.0.1", "11.0.0.1", PROMPT),
            ("example.com", "example.com", "", PROMPT),
            ("", "", "", PROMPT),
        ] {
            assert_eq!(
                decision(site, page, frame),
                expected,
                "{site} {page} {frame}"
            );
        }
    }

    #[test]
    fn the_media_capture_encoding_matches_its_selector() {
        let selector =
            "webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:";
        let arguments = MEDIA_CAPTURE_TYPES.to_str().unwrap();
        let arguments = arguments.strip_prefix("v@:").unwrap().replace("@?", "B");
        assert_eq!(arguments.chars().count(), selector.matches(':').count());
    }
}
