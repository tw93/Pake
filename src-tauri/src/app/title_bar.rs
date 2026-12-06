//! macOS title-bar double-click handling.
//!
//! When a window uses `TitleBarStyle::Transparent` (`titlebarAppearsTransparent = true`
//! without `FullSizeContentView`), AppKit on macOS 26/27 routes title-bar hit tests to
//! `NSThemeFrame` instead of `NSTitlebarView`, so the built-in title-bar double-click
//! Zoom/Minimize gesture stops firing. And when `hide_title_bar` is enabled, the
//! injected `#pake-top-dom` strip intercepts double-clicks before AppKit sees them.
//!
//! Both paths share `perform_double_click_action`, which reads macOS's own
//! `AppleActionOnDoubleClick` preference (`Maximize`/`Fill`, `Minimize`, or `None`)
//! and dispatches the matching native `NSWindow` action.

/// Native action mapped from macOS `AppleActionOnDoubleClick`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DoubleClickAction {
    Zoom,
    Minimize,
    None,
}

/// Maps `NSUserDefaults`'s `AppleActionOnDoubleClick` value to the native action.
/// macOS defaults to Zoom/Fill when the key is unset.
pub fn parse_double_click_action(value: Option<&str>) -> DoubleClickAction {
    match value.map(str::trim) {
        Some("None") => DoubleClickAction::None,
        Some("Minimize") => DoubleClickAction::Minimize,
        Some("Maximize") | Some("Fill") | None | Some(_) => DoubleClickAction::Zoom,
    }
}

/// True when a window-relative point lies inside the title-bar strip above the
/// content layout rect, excluding the content area below it.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
pub fn is_in_title_bar_strip(point_y: f64, content_max_y: f64, frame_height: f64) -> bool {
    point_y >= content_max_y && point_y <= frame_height && frame_height > content_max_y
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{is_in_title_bar_strip, parse_double_click_action, DoubleClickAction};
    use block2::RcBlock;
    use dispatch::Queue;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_app_kit::{NSEvent, NSEventMask, NSView, NSWindow, NSWindowStyleMask};
    use objc2_foundation::{NSPoint, NSRect, NSString, NSUserDefaults};
    use std::ffi::c_void;
    use std::ptr::NonNull;
    use std::sync::OnceLock;
    use tauri::{AppHandle, Manager, WebviewWindow};

    static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
    static MONITOR_INSTALLED: OnceLock<()> = OnceLock::new();

    fn configured_action() -> DoubleClickAction {
        let key = NSString::from_str("AppleActionOnDoubleClick");
        let defaults = NSUserDefaults::standardUserDefaults();
        let value = defaults.stringForKey(&key).map(|s| s.to_string());
        parse_double_click_action(value.as_deref())
    }

    /// Executes the user's configured macOS title-bar double-click action on `ns_window`.
    unsafe fn apply_action(ns_window: &NSWindow) {
        let mask = ns_window.styleMask();
        if mask.contains(NSWindowStyleMask::FullScreen) {
            return;
        }
        match configured_action() {
            DoubleClickAction::None => {}
            DoubleClickAction::Minimize => {
                if mask.contains(NSWindowStyleMask::Miniaturizable) {
                    ns_window.performMiniaturize(None);
                }
            }
            DoubleClickAction::Zoom => {
                if mask.contains(NSWindowStyleMask::Resizable) {
                    ns_window.performZoom(None);
                }
            }
        }
    }

    /// Runs the macOS title-bar double-click action for a Tauri window (used by
    /// the injected `#pake-top-dom` drag strip under `hide_title_bar`).
    pub fn perform_double_click_action(window: &WebviewWindow) {
        let window = window.clone();
        Queue::main().exec_async(move || {
            let Ok(ptr) = window.ns_window() else {
                return;
            };
            unsafe {
                if let Some(ns_window) = Retained::retain(ptr as *mut NSWindow) {
                    apply_action(&ns_window);
                }
            }
        });
    }

    /// Installs one process-wide local `LeftMouseUp` monitor that restores native
    /// double-click behavior on transparent macOS title bars where AppKit routes
    /// empty-bar clicks to `NSThemeFrame`.
    pub fn install_transparent_double_click(app: &AppHandle) {
        let _ = APP_HANDLE.set(app.clone());
        if MONITOR_INSTALLED.set(()).is_err() {
            return;
        }

        Queue::main().exec_async(move || unsafe {
            let handler = RcBlock::new(|event_ptr: NonNull<NSEvent>| -> *mut NSEvent {
                let event: &NSEvent = event_ptr.as_ref();
                if event.clickCount() != 2 {
                    return event_ptr.as_ptr();
                }

                let Some(app) = APP_HANDLE.get() else {
                    return event_ptr.as_ptr();
                };

                let window_obj: *mut NSWindow = msg_send![event, window];
                if window_obj.is_null() {
                    return event_ptr.as_ptr();
                }
                let Some(ns_window) = Retained::retain(window_obj) else {
                    return event_ptr.as_ptr();
                };

                // Only act on our own Tauri windows with a transparent non-overlay title bar.
                let raw_ptr = window_obj as *mut c_void;
                let owns_window = app
                    .webview_windows()
                    .values()
                    .any(|w| w.ns_window().ok() == Some(raw_ptr));
                if !owns_window
                    || !ns_window.titlebarAppearsTransparent()
                    || ns_window
                        .styleMask()
                        .contains(NSWindowStyleMask::FullSizeContentView)
                {
                    return event_ptr.as_ptr();
                }

                let loc: NSPoint = event.locationInWindow();
                let frame: NSRect = ns_window.frame();
                let content_layout: NSRect = ns_window.contentLayoutRect();
                let content_max_y = content_layout.origin.y + content_layout.size.height;
                if !is_in_title_bar_strip(loc.y, content_max_y, frame.size.height) {
                    return event_ptr.as_ptr();
                }

                // Only handle empty title-bar clicks that hit NSThemeFrame directly,
                // leaving traffic lights, nav buttons, tab bar controls, and webview
                // content untouched.
                let Some(content_view) = ns_window.contentView() else {
                    return event_ptr.as_ptr();
                };
                let Some(theme_frame) = content_view.superview() else {
                    return event_ptr.as_ptr();
                };
                let hit: *mut NSView = msg_send![&*theme_frame, hitTest: loc];
                if hit.is_null() {
                    return event_ptr.as_ptr();
                }
                let hit_obj = &*(hit as *const AnyObject);
                let class_name: Retained<NSString> = msg_send![hit_obj, className];
                if class_name.to_string() != "NSThemeFrame" {
                    return event_ptr.as_ptr();
                }

                apply_action(&ns_window);
                std::ptr::null_mut()
            });

            let monitor: *mut AnyObject = msg_send![
                class!(NSEvent),
                addLocalMonitorForEventsMatchingMask: NSEventMask::LeftMouseUp,
                handler: &*handler
            ];
            if let Some(retained) = Retained::retain(monitor) {
                // Intentionally kept alive for the process lifetime.
                std::mem::forget(retained);
            }
        });
    }
}

#[cfg(target_os = "macos")]
pub use macos::{install_transparent_double_click, perform_double_click_action};

#[cfg(test)]
mod tests {
    use super::{is_in_title_bar_strip, parse_double_click_action, DoubleClickAction};

    #[test]
    fn parses_macos_titlebar_double_click_preferences() {
        assert_eq!(parse_double_click_action(None), DoubleClickAction::Zoom);
        assert_eq!(
            parse_double_click_action(Some("Maximize")),
            DoubleClickAction::Zoom
        );
        assert_eq!(
            parse_double_click_action(Some("Fill")),
            DoubleClickAction::Zoom
        );
        assert_eq!(
            parse_double_click_action(Some("Minimize")),
            DoubleClickAction::Minimize
        );
        assert_eq!(
            parse_double_click_action(Some("None")),
            DoubleClickAction::None
        );
        assert_eq!(
            parse_double_click_action(Some(" Minimize ")),
            DoubleClickAction::Minimize
        );
    }

    #[test]
    fn detects_points_strictly_within_the_title_bar_strip() {
        // 600pt content height + 32pt title bar = 632pt total frame height.
        assert!(is_in_title_bar_strip(616.0, 600.0, 632.0));
        assert!(is_in_title_bar_strip(600.0, 600.0, 632.0));
        assert!(is_in_title_bar_strip(632.0, 600.0, 632.0));
        assert!(!is_in_title_bar_strip(599.5, 600.0, 632.0));
        assert!(!is_in_title_bar_strip(633.0, 600.0, 632.0));
        assert!(!is_in_title_bar_strip(600.0, 600.0, 600.0));
    }
}
