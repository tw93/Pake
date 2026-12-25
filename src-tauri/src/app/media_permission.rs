//! Camera, microphone, screen share, geolocation, and spellcheck for pages on Linux.
//!
//! WebKitGTK refuses `getUserMedia`, `getDisplayMedia`, and geolocation unless
//! the embedder answers its `permission-request` signal, and neither wry nor
//! Pake did for screen share or geolocation (and screen share previously fell
//! into the microphone label). Linux has no system prompt for this as macOS
//! and WebView2 do, so Pake asks once per site and permission kind.
//!
//! Outside incognito mode, granted camera, microphone, and geolocation answers
//! are saved under `app_data_dir/media-permissions.json` so subsequent launches
//! remember them. Denials stay in memory for the current run only so users are
//! never locked out without a settings UI, and screen sharing always asks once
//! per run.

use crate::util::UiLanguage;
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

#[cfg(any(target_os = "linux", test))]
pub const STORE_FILE: &str = "media-permissions.json";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PermissionKind {
    CameraAndMicrophone,
    Camera,
    Microphone,
    Screen,
    Location,
}

impl PermissionKind {
    pub fn from_media(audio: bool, video: bool, display: bool) -> Self {
        if display {
            PermissionKind::Screen
        } else {
            match (audio, video) {
                (true, true) => PermissionKind::CameraAndMicrophone,
                (false, true) => PermissionKind::Camera,
                _ => PermissionKind::Microphone,
            }
        }
    }

    fn key_suffix(self) -> &'static str {
        match self {
            PermissionKind::CameraAndMicrophone => "11",
            PermissionKind::Camera => "01",
            PermissionKind::Microphone => "10",
            PermissionKind::Screen => "screen",
            PermissionKind::Location => "location",
        }
    }
}

#[cfg(target_os = "linux")]
pub fn install(webview: &tauri::webview::PlatformWebview, store_path: Option<std::path::PathBuf>) {
    use gtk::prelude::*;
    use std::cell::{Cell, RefCell};
    use webkit2gtk::glib::translate::ToGlibPtr;
    use webkit2gtk::{
        DeviceInfoPermissionRequest, GeolocationPermissionRequest, PermissionRequestExt,
        SettingsExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt, WebContextExt,
        WebViewExt,
    };

    thread_local! {
        /// The answers given in this run (plus saved grants), by host and permission kind.
        static ANSWERS: RefCell<HashMap<String, bool>> = RefCell::new(HashMap::new());
        static LOADED: Cell<bool> = const { Cell::new(false) };
    }

    if let Some(path) = store_path.as_deref() {
        if !LOADED.replace(true) {
            let saved = load_saved_answers(path);
            ANSWERS.with(|answers| {
                let mut answers = answers.borrow_mut();
                for (key, allowed) in saved {
                    answers.entry(key).or_insert(allowed);
                }
            });
        }
    }

    fn answer(request: &webkit2gtk::PermissionRequest, allowed: bool) {
        if allowed {
            request.allow();
        } else {
            request.deny();
        }
    }

    fn host_was_allowed_media(host: &str) -> bool {
        let prefix = format!("{host}|");
        ANSWERS.with(|answers| {
            answers.borrow().iter().any(|(key, allowed)| {
                *allowed
                    && key.starts_with(&prefix)
                    && !key.ends_with("|location")
                    && !key.ends_with("|screen")
            })
        })
    }

    let gtk_webview = webview.inner();
    if let Some(settings) = WebViewExt::settings(&gtk_webview) {
        settings.set_enable_media_stream(true);
        settings.set_enable_webrtc(true);
    }
    if let Some(context) = WebViewExt::context(&gtk_webview) {
        context.set_spell_checking_enabled(true);
    }

    gtk_webview.connect_permission_request(move |webview, request| {
        let host = webview
            .uri()
            .and_then(|uri| tauri::Url::parse(uri.as_str()).ok())
            .and_then(|url| url.host_str().map(str::to_owned))
            .unwrap_or_default();

        // Device labels in enumerateDevices follow what the site was already allowed.
        if request.is::<DeviceInfoPermissionRequest>() {
            if host_was_allowed_media(&host) {
                request.allow();
            } else {
                request.deny();
            }
            return true;
        }

        let kind = if request.is::<GeolocationPermissionRequest>() {
            PermissionKind::Location
        } else if let Some(media) = request.downcast_ref::<UserMediaPermissionRequest>() {
            let display = unsafe {
                webkit2gtk::ffi::webkit_user_media_permission_is_for_display_device(
                    media.to_glib_none().0,
                ) != 0
            };
            PermissionKind::from_media(
                media.is_for_audio_device(),
                media.is_for_video_device(),
                display,
            )
        } else {
            return false;
        };

        let key = answer_key_for_kind(&host, kind);
        if let Some(allowed) = ANSWERS.with(|answers| answers.borrow().get(&key).copied()) {
            answer(request, allowed);
            return true;
        }

        let parent = webview
            .toplevel()
            .and_then(|widget| widget.downcast::<gtk::Window>().ok());
        let (question, deny, allow) = prompt_text_for_kind(&host, kind, UiLanguage::system());
        let dialog = gtk::MessageDialog::new(
            parent.as_ref(),
            gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT,
            gtk::MessageType::Question,
            gtk::ButtonsType::None,
            &question,
        );
        dialog.add_button(deny, gtk::ResponseType::Reject);
        dialog.add_button(allow, gtk::ResponseType::Accept);
        let request = request.clone();
        let persist_path = store_path.clone();
        // The request is answered once: destroying the dialog raises no second response, where
        // close() would send a delete-event and with it another one.
        let answered = Cell::new(false);
        dialog.connect_response(move |dialog, response| {
            if answered.replace(true) {
                return;
            }
            // Closing the dialog without choosing is a refusal that is asked again next time.
            if matches!(
                response,
                gtk::ResponseType::Accept | gtk::ResponseType::Reject
            ) {
                let allowed = response == gtk::ResponseType::Accept;
                ANSWERS.with(|answers| answers.borrow_mut().insert(key.clone(), allowed));
                if should_persist(&host, kind, allowed) {
                    if let Some(path) = persist_path.as_deref() {
                        if let Err(error) = save_answer(path, &key, allowed) {
                            eprintln!("[Pake] Could not save media permissions: {error}");
                        }
                    }
                }
                answer(&request, allowed);
            } else {
                request.deny();
            }
            unsafe { dialog.destroy() };
        });
        dialog.show();
        true
    });
}

pub(crate) fn dirs_have_isobmff_plugin(dirs: &[&Path]) -> bool {
    dirs.iter().any(|dir| {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return false;
        };
        entries.flatten().any(|entry| {
            if !entry.path().is_file() {
                return false;
            }
            entry.file_name().to_str().is_some_and(|name| {
                name.starts_with("libgstisobmff.so") || name.starts_with("libgstfmp4.so")
            })
        })
    })
}

/// Checks whether the active GStreamer plugin paths provide `isobmff` or
/// `fmp4` (`isofmp4mux`). Without either plugin, WebKitGTK's `MediaRecorder`
/// falls back to a broken `mp4mux` preset and fails to start recording.
#[cfg(target_os = "linux")]
pub fn has_gstreamer_isobmff_plugin() -> bool {
    let mut dirs: Vec<std::path::PathBuf> = Vec::new();
    for var in [
        "GST_PLUGIN_SYSTEM_PATH_1_0",
        "GST_PLUGIN_SYSTEM_PATH",
        "GST_PLUGIN_PATH_1_0",
        "GST_PLUGIN_PATH",
    ] {
        if let Some(value) = std::env::var_os(var) {
            dirs.extend(std::env::split_paths(&value));
        }
    }
    for standard in [
        "/usr/lib64/gstreamer-1.0",
        #[cfg(target_arch = "x86_64")]
        "/usr/lib/x86_64-linux-gnu/gstreamer-1.0",
        #[cfg(target_arch = "aarch64")]
        "/usr/lib/aarch64-linux-gnu/gstreamer-1.0",
        "/usr/lib/gstreamer-1.0",
        "/usr/local/lib64/gstreamer-1.0",
        "/usr/local/lib/gstreamer-1.0",
    ] {
        dirs.push(std::path::PathBuf::from(standard));
    }
    let refs: Vec<&Path> = dirs.iter().map(std::path::PathBuf::as_path).collect();
    dirs_have_isobmff_plugin(&refs)
}

pub(crate) fn should_persist(host: &str, kind: PermissionKind, allowed: bool) -> bool {
    allowed && !host.is_empty() && kind != PermissionKind::Screen
}

fn is_valid_saved_entry(key: &str, allowed: bool) -> bool {
    if !allowed {
        return false;
    }
    matches!(
        key.rsplit_once('|'),
        Some((host, suffix))
            if !host.is_empty() && matches!(suffix, "11" | "01" | "10" | "location")
    )
}

pub(crate) fn load_saved_answers(path: &Path) -> HashMap<String, bool> {
    let raw = match std::fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return HashMap::new(),
        Err(error) => {
            eprintln!("[Pake] Could not read saved media permissions: {error}");
            return HashMap::new();
        }
    };
    let parsed: HashMap<String, bool> = match serde_json::from_str(&raw) {
        Ok(parsed) => parsed,
        Err(error) => {
            eprintln!("[Pake] Could not read saved media permissions: {error}");
            return HashMap::new();
        }
    };
    parsed
        .into_iter()
        .filter(|(key, allowed)| is_valid_saved_entry(key, *allowed))
        .collect()
}

pub(crate) fn save_answer(path: &Path, key: &str, allowed: bool) -> std::io::Result<()> {
    if !is_valid_saved_entry(key, allowed) {
        return Ok(());
    }
    let mut saved: BTreeMap<String, bool> = load_saved_answers(path).into_iter().collect();
    saved.insert(key.to_string(), allowed);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let content = serde_json::to_string_pretty(&saved).map_err(std::io::Error::other)?;
    let temp_path = path.with_extension(format!("json.tmp.{}", std::process::id()));
    if let Err(error) = std::fs::write(&temp_path, content) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(error);
    }
    if let Err(error) = std::fs::rename(&temp_path, path) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(error);
    }
    Ok(())
}

pub(crate) fn answer_key_for_kind(host: &str, kind: PermissionKind) -> String {
    format!("{host}|{}", kind.key_suffix())
}

#[cfg(test)]
pub(crate) fn answer_key(host: &str, audio: bool, video: bool) -> String {
    answer_key_for_kind(host, PermissionKind::from_media(audio, video, false))
}

/// Localized permission prompt question and its two buttons (refusal first) across all 5 UI languages.
pub(crate) fn prompt_text_for_kind(
    host: &str,
    kind: PermissionKind,
    language: UiLanguage,
) -> (String, &'static str, &'static str) {
    let site = if host.is_empty() { "This page" } else { host };
    match language {
        UiLanguage::English => {
            let question = match kind {
                PermissionKind::CameraAndMicrophone => {
                    format!("{site} wants to use your camera and microphone")
                }
                PermissionKind::Camera => format!("{site} wants to use your camera"),
                PermissionKind::Microphone => format!("{site} wants to use your microphone"),
                PermissionKind::Screen => format!("{site} wants to share your screen"),
                PermissionKind::Location => format!("{site} wants to access your location"),
            };
            (question, "Don't Allow", "Allow")
        }
        UiLanguage::SimplifiedChinese => {
            let site = if host.is_empty() { "此页面" } else { host };
            let target = match kind {
                PermissionKind::CameraAndMicrophone => "使用摄像头和麦克风",
                PermissionKind::Camera => "使用摄像头",
                PermissionKind::Microphone => "使用麦克风",
                PermissionKind::Screen => "共享您的屏幕",
                PermissionKind::Location => "获取您的位置信息",
            };
            (format!("{site} 想{target}"), "不允许", "允许")
        }
        UiLanguage::TraditionalChinese => {
            let site = if host.is_empty() { "此頁面" } else { host };
            let target = match kind {
                PermissionKind::CameraAndMicrophone => "使用攝影機與麥克風",
                PermissionKind::Camera => "使用攝影機",
                PermissionKind::Microphone => "使用麥克風",
                PermissionKind::Screen => "分享您的螢幕畫面",
                PermissionKind::Location => "存取您的位置資訊",
            };
            (format!("{site} 想要{target}"), "不允許", "允許")
        }
        UiLanguage::German => {
            let site = if host.is_empty() { "Diese Seite" } else { host };
            let question = match kind {
                PermissionKind::CameraAndMicrophone => {
                    format!("{site} möchte auf Ihre Kamera und Ihr Mikrofon zugreifen")
                }
                PermissionKind::Camera => format!("{site} möchte auf Ihre Kamera zugreifen"),
                PermissionKind::Microphone => format!("{site} möchte auf Ihr Mikrofon zugreifen"),
                PermissionKind::Screen => format!("{site} möchte Ihren Bildschirm teilen"),
                PermissionKind::Location => format!("{site} möchte auf Ihren Standort zugreifen"),
            };
            (question, "Nicht erlauben", "Erlauben")
        }
        UiLanguage::French => {
            let site = if host.is_empty() { "Cette page" } else { host };
            let question = match kind {
                PermissionKind::CameraAndMicrophone => {
                    format!("{site} souhaite utiliser votre caméra et votre microphone")
                }
                PermissionKind::Camera => format!("{site} souhaite utiliser votre caméra"),
                PermissionKind::Microphone => format!("{site} souhaite utiliser votre microphone"),
                PermissionKind::Screen => format!("{site} souhaite partager votre écran"),
                PermissionKind::Location => format!("{site} souhaite accéder à votre position"),
            };
            (question, "Ne pas autoriser", "Autoriser")
        }
    }
}

#[cfg(test)]
pub(crate) fn prompt_text(
    host: &str,
    audio: bool,
    video: bool,
    chinese: bool,
) -> (String, &'static str, &'static str) {
    let language = if chinese {
        UiLanguage::SimplifiedChinese
    } else {
        UiLanguage::English
    };
    prompt_text_for_kind(
        host,
        PermissionKind::from_media(audio, video, false),
        language,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_prompt_names_the_site_and_only_the_devices_asked_for() {
        assert_eq!(
            prompt_text("meet.google.com", true, true, false).0,
            "meet.google.com wants to use your camera and microphone"
        );
        assert_eq!(
            prompt_text("chatgpt.com", true, false, false).0,
            "chatgpt.com wants to use your microphone"
        );
        assert_eq!(
            prompt_text("meet.google.com", false, true, true),
            ("meet.google.com 想使用摄像头".to_string(), "不允许", "允许")
        );
    }

    #[test]
    fn screen_share_and_geolocation_use_distinct_prompts_in_all_five_languages() {
        assert_eq!(
            PermissionKind::from_media(false, false, true),
            PermissionKind::Screen
        );
        for language in UiLanguage::all() {
            let (screen_q, deny, allow) =
                prompt_text_for_kind("meet.google.com", PermissionKind::Screen, language);
            let (mic_q, _, _) =
                prompt_text_for_kind("meet.google.com", PermissionKind::Microphone, language);
            let (loc_q, _, _) =
                prompt_text_for_kind("maps.google.com", PermissionKind::Location, language);
            assert_ne!(
                screen_q, mic_q,
                "screen share called microphone in {language:?}"
            );
            assert_ne!(loc_q, mic_q);
            assert_ne!(deny, allow);
        }
    }

    #[test]
    fn an_answer_is_kept_per_site_and_device_kinds() {
        assert_ne!(
            answer_key("a.example", true, false),
            answer_key("a.example", true, true)
        );
        assert_ne!(
            answer_key("a.example", true, true),
            answer_key("b.example", true, true)
        );
        assert_ne!(
            answer_key_for_kind("a.example", PermissionKind::Microphone),
            answer_key_for_kind("a.example", PermissionKind::Screen)
        );
        assert_ne!(
            answer_key_for_kind("a.example", PermissionKind::Screen),
            answer_key_for_kind("a.example", PermissionKind::Location)
        );
    }

    struct TempDir(std::path::PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
            let seq = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "pake-media-perm-test-{}-{}-{}",
                std::process::id(),
                seq,
                label
            ));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn persists_only_allowed_non_screen_permissions_for_named_hosts() {
        for kind in [
            PermissionKind::Microphone,
            PermissionKind::Camera,
            PermissionKind::CameraAndMicrophone,
            PermissionKind::Location,
        ] {
            assert!(should_persist("example.com", kind, true));
            assert!(!should_persist("example.com", kind, false));
            assert!(!should_persist("", kind, true));
        }
        assert!(!should_persist("example.com", PermissionKind::Screen, true));
        assert!(!should_persist(
            "example.com",
            PermissionKind::Screen,
            false
        ));
    }

    #[test]
    fn saved_permissions_round_trip_and_filter_invalid_entries() {
        let dir = TempDir::new("store");
        let file = dir.path().join("nested").join(STORE_FILE);

        assert!(load_saved_answers(&file).is_empty());

        save_answer(&file, "example.com|10", true).unwrap();
        save_answer(&file, "example.com|location", true).unwrap();
        save_answer(&file, "example.com|screen", true).unwrap();
        save_answer(&file, "example.com|01", false).unwrap();
        save_answer(&file, "|10", true).unwrap();

        let loaded = load_saved_answers(&file);
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded.get("example.com|10"), Some(&true));
        assert_eq!(loaded.get("example.com|location"), Some(&true));

        // Invalid entries written externally are filtered out on load.
        std::fs::write(
            &file,
            r#"{
                "example.com|11": true,
                "example.com|screen": true,
                "example.com|01": false,
                "|10": true,
                "example.com|unknown": true
            }"#,
        )
        .unwrap();
        let filtered = load_saved_answers(&file);
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered.get("example.com|11"), Some(&true));

        // Corrupt JSON falls back to an empty map without panicking.
        std::fs::write(&file, "{not valid json").unwrap();
        assert!(load_saved_answers(&file).is_empty());
    }

    #[test]
    fn detects_isobmff_or_fmp4_plugin_in_gstreamer_dirs() {
        let dir = TempDir::new("isobmff");
        let empty = dir.path().join("empty");
        let missing = dir.path().join("missing");
        let other = dir.path().join("other");
        let with_isobmff = dir.path().join("with-isobmff");
        let with_fmp4 = dir.path().join("with-fmp4");
        for path in [&empty, &other, &with_isobmff, &with_fmp4] {
            std::fs::create_dir_all(path).unwrap();
        }
        std::fs::write(other.join("libgstapp.so"), b"").unwrap();
        std::fs::write(with_isobmff.join("libgstisobmff.so"), b"").unwrap();
        std::fs::write(with_fmp4.join("libgstfmp4.so.0"), b"").unwrap();

        assert!(!dirs_have_isobmff_plugin(&[
            missing.as_path(),
            empty.as_path(),
            other.as_path()
        ]));
        assert!(dirs_have_isobmff_plugin(&[
            other.as_path(),
            with_isobmff.as_path()
        ]));
        assert!(dirs_have_isobmff_plugin(&[
            other.as_path(),
            with_fmp4.as_path()
        ]));
    }
}
