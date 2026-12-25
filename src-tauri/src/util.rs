use crate::app::config::PakeConfig;
use crate::app::window::MultiWindowState;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Config, Manager, WebviewWindow};

pub fn get_pake_config() -> (PakeConfig, Config) {
    #[cfg(feature = "cli-build")]
    let pake_config: PakeConfig = serde_json::from_str(include_str!("../.pake/pake.json"))
        .expect("Failed to parse pake config");

    #[cfg(not(feature = "cli-build"))]
    let pake_config: PakeConfig =
        serde_json::from_str(include_str!("../pake.json")).expect("Failed to parse pake config");

    #[cfg(feature = "cli-build")]
    let tauri_config: Config = serde_json::from_str(include_str!("../.pake/tauri.conf.json"))
        .expect("Failed to parse tauri config");

    #[cfg(not(feature = "cli-build"))]
    let tauri_config: Config = serde_json::from_str(include_str!("../tauri.conf.json"))
        .expect("Failed to parse tauri config");

    // Only the prebuilt template reads a runtime override; CLI-built apps keep
    // their compiled configuration even if a pake-runtime folder appears.
    #[cfg(feature = "runtime-template")]
    let runtime_dir = std::env::current_exe()
        .ok()
        .and_then(|exe| runtime_dir_for_exe(&exe));
    #[cfg(not(feature = "runtime-template"))]
    let runtime_dir: Option<PathBuf> = None;
    match apply_runtime_override(pake_config, tauri_config, runtime_dir.as_deref()) {
        Ok(configs) => configs,
        Err(error) => {
            eprintln!("[Pake] Invalid runtime configuration: {error}");
            std::process::exit(1);
        }
    }
}

const RUNTIME_DIR: &str = "pake-runtime";

/// App identity supplied next to a runtime `pake.json`.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeApp {
    identifier: String,
    product_name: String,
}

/// macOS keeps overrides in `Contents/Resources/pake-runtime`; other platforms
/// use `pake-runtime` next to the executable.
#[cfg_attr(not(feature = "runtime-template"), allow(dead_code))]
fn runtime_dir_for_exe(exe: &Path) -> Option<PathBuf> {
    let exe_dir = exe.parent()?;
    #[cfg(target_os = "macos")]
    let base = exe_dir.parent()?.join("Resources");
    #[cfg(not(target_os = "macos"))]
    let base = exe_dir.to_path_buf();
    Some(base.join(RUNTIME_DIR))
}

fn read_optional(path: &Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(path) {
        Ok(contents) => Ok(Some(contents)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("cannot read {}: {error}", path.display())),
    }
}

/// Without `pake-runtime/pake.json` the compiled configuration is returned
/// unchanged. When it exists, `app.json` is required and both must parse.
fn apply_runtime_override(
    mut pake_config: PakeConfig,
    mut tauri_config: Config,
    runtime_dir: Option<&Path>,
) -> Result<(PakeConfig, Config), String> {
    let Some(dir) = runtime_dir else {
        return Ok((pake_config, tauri_config));
    };
    let pake_path = dir.join("pake.json");
    let Some(pake_json) = read_optional(&pake_path)? else {
        return Ok((pake_config, tauri_config));
    };
    let app_path = dir.join("app.json");
    let app_json =
        read_optional(&app_path)?.ok_or_else(|| format!("{} is missing", app_path.display()))?;

    pake_config = serde_json::from_str(&pake_json)
        .map_err(|error| format!("cannot parse {}: {error}", pake_path.display()))?;
    if pake_config.windows.is_empty() {
        return Err(format!("{} defines no windows", pake_path.display()));
    }
    let app: RuntimeApp = serde_json::from_str(&app_json)
        .map_err(|error| format!("cannot parse {}: {error}", app_path.display()))?;
    if app.identifier.trim().is_empty() || app.product_name.trim().is_empty() {
        return Err(format!(
            "{} needs a non-empty identifier and productName",
            app_path.display()
        ));
    }
    // The identifier names per-app folders and the Windows AppUserModelID.
    if !is_valid_identifier(&app.identifier) {
        return Err(format!(
            "{} has an invalid identifier {:?}",
            app_path.display(),
            app.identifier
        ));
    }

    pake_config.runtime_custom_js = read_optional(&dir.join("custom.js"))?;
    if !pake_config.system_tray_path.is_empty()
        && Path::new(&pake_config.system_tray_path).is_relative()
    {
        pake_config.system_tray_path = dir
            .join(&pake_config.system_tray_path)
            .to_string_lossy()
            .into_owned();
    }
    pake_config.runtime_extensions = runtime_extensions(dir);
    pake_config.runtime_site = runtime_site(dir, &pake_config.windows[0])?;
    pake_config.runtime_app = true;
    tauri_config.identifier = app.identifier;
    tauri_config.product_name = Some(app.product_name);
    Ok((pake_config, tauri_config))
}

/// `pake-runtime/extensions` when at least one folder in it has a manifest.
/// Linux has no browser extensions in WebKitGTK, so it never reports one.
fn runtime_extensions(dir: &Path) -> Option<PathBuf> {
    if cfg!(target_os = "linux") {
        return None;
    }
    let directory = dir.join("extensions");
    std::fs::read_dir(&directory)
        .ok()?
        .filter_map(Result::ok)
        .any(|entry| entry.path().join("manifest.json").is_file())
        .then_some(directory)
}

/// `pake-runtime/site` for a window whose `url_type` is `local`, None for a
/// web page. A local window's `url` names its entry file inside that folder, a
/// plain relative path, and the folder must hold it.
fn runtime_site(
    dir: &Path,
    window: &crate::app::config::WindowConfig,
) -> Result<Option<PathBuf>, String> {
    if window.url_type != "local" {
        return Ok(None);
    }
    let site = dir.join("site");
    let entry = crate::app::local_site::relative_path(&window.url).ok_or_else(|| {
        format!(
            "local url {:?} is not a path inside the site folder",
            window.url
        )
    })?;
    if !site.join(&entry).is_file() {
        return Err(format!("{} has no {}", site.display(), entry.display()));
    }
    Ok(Some(site))
}

/// Same rule as the CLI's --identifier check, capped at the 128 characters an
/// AppUserModelID allows.
fn is_valid_identifier(id: &str) -> bool {
    let bytes = id.as_bytes();
    id.len() <= 128
        && bytes.first().is_some_and(u8::is_ascii_alphabetic)
        && bytes.last().is_some_and(u8::is_ascii_alphanumeric)
        && bytes
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || *b == b'.' || *b == b'-')
}

/// Folder under the config dir that holds the WebView profile (WebView2's
/// EBWebView on Windows). CLI apps keep their product-name folder; a runtime
/// app uses its identifier so a rename keeps its logins and a generated name
/// cannot land in another program's folder.
pub fn data_dir_name(pake_config: &PakeConfig, tauri_config: &Config) -> String {
    if pake_config.runtime_app {
        tauri_config.identifier.clone()
    } else {
        tauri_config
            .product_name
            .clone()
            .unwrap_or_else(|| "pake".to_string())
    }
}

/// Must run before any window exists; the shell reads the ID at window creation.
#[cfg(windows)]
pub fn set_app_user_model_id(id: &str) {
    use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
    let wide: Vec<u16> = id.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: `wide` is a NUL-terminated UTF-16 buffer that outlives the call.
    let result = unsafe { SetCurrentProcessExplicitAppUserModelID(wide.as_ptr()) };
    if result < 0 {
        eprintln!("[Pake] Could not set the AppUserModelID {id}: HRESULT {result:#010x}");
    }
}

pub fn get_data_dir(app: &AppHandle, package_name: String) -> std::io::Result<PathBuf> {
    let data_dir = app
        .path()
        .config_dir()
        .map_err(|err| {
            std::io::Error::new(
                std::io::ErrorKind::NotFound,
                format!("Failed to resolve config dir: {err}"),
            )
        })?
        .join(package_name);

    if !data_dir.exists() {
        std::fs::create_dir_all(&data_dir).map_err(|err| {
            std::io::Error::new(
                err.kind(),
                format!("Can't create dir {}: {err}", data_dir.display()),
            )
        })?;
    }

    Ok(data_dir)
}

pub fn read_last_url(path: &Path) -> std::io::Result<Option<tauri::Url>> {
    match std::fs::read_to_string(path) {
        Ok(value) => Ok(tauri::Url::parse(&value)
            .ok()
            .filter(|url| matches!(url.scheme(), "http" | "https"))),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

pub fn write_last_url(path: &Path, url: &tauri::Url) -> std::io::Result<()> {
    if matches!(url.scheme(), "http" | "https") {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(path, url.as_str())?;
    }
    Ok(())
}

/// The title bar color last painted on macOS, stored as `r,g,b`, so the next
/// launch opens in it instead of flashing the default bar first.
#[cfg(any(target_os = "macos", test))]
pub fn parse_title_bar_color(value: &str) -> Option<(u8, u8, u8)> {
    let mut parts = value
        .trim()
        .split(',')
        .map(|part| part.trim().parse::<u8>());
    let color = (
        parts.next()?.ok()?,
        parts.next()?.ok()?,
        parts.next()?.ok()?,
    );
    parts.next().is_none().then_some(color)
}

#[cfg(any(target_os = "macos", test))]
pub fn read_title_bar_color(path: &Path) -> Option<(u8, u8, u8)> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|value| parse_title_bar_color(&value))
}

#[cfg(any(target_os = "macos", test))]
pub fn write_title_bar_color(path: &Path, (red, green, blue): (u8, u8, u8)) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, format!("{red},{green},{blue}"))
}

/// Fits a configured window into the monitor's work area, leaving room for
/// the title bar, so a tall preset never opens past the bottom of the screen.
/// All values share one unit: logical points on macOS and Linux, physical
/// pixels on Windows, where the config size is read as physical.
pub fn fit_to_work_area(
    width: f64,
    height: f64,
    area: Option<(f64, f64)>,
    chrome: f64,
) -> (f64, f64) {
    match area {
        Some((area_width, area_height)) if area_width > 0.0 && area_height > chrome => {
            (width.min(area_width), height.min(area_height - chrome))
        }
        _ => (width, height),
    }
}

/// Both native and IPC downloads use the trusted, packaged configuration.
pub fn get_download_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let state = app
        .try_state::<MultiWindowState>()
        .ok_or("Missing app download configuration")?;
    let configured = &state.pake_config.download_dir;
    let directory = if configured.is_empty() {
        app.path().download_dir().map_err(|e| e.to_string())?
    } else {
        let home = if configured == "~" || configured.starts_with("~/") {
            Some(app.path().home_dir().map_err(|e| e.to_string())?)
        } else {
            None
        };
        expand_download_dir(configured, home.as_deref())?
    };
    std::fs::create_dir_all(&directory).map_err(|e| {
        format!(
            "Cannot create download directory {}: {e}",
            directory.display()
        )
    })?;
    Ok(directory)
}

fn expand_download_dir(configured: &str, home: Option<&Path>) -> Result<PathBuf, String> {
    let directory = if configured == "~" || configured.starts_with("~/") {
        let home = home.ok_or("Cannot resolve the app user's home directory")?;
        let relative = Path::new(configured.strip_prefix("~/").unwrap_or(""));
        if relative.has_root()
            || matches!(
                relative.components().next(),
                Some(std::path::Component::Prefix(_))
            )
        {
            return Err(
                "Download directory after ~/ must be relative to the home directory".into(),
            );
        }
        home.join(relative)
    } else {
        PathBuf::from(configured)
    };
    if !directory.is_absolute() || configured.contains('\0') {
        return Err("Download directory must be an absolute path or ~/path".into());
    }
    Ok(directory)
}

pub fn show_toast(window: &WebviewWindow, message: &str) {
    let script = format!(r#"pakeToast("{message}");"#);
    if let Err(error) = window.eval(&script) {
        eprintln!("[Pake] Failed to show toast: {error}");
    }
}

/// The file the last finished download wrote, so its toast can show it in the file manager.
/// The page only asks for "the last download"; it never names a path itself.
#[derive(Default)]
pub struct LastDownload(pub std::sync::Mutex<Option<PathBuf>>);

/// The success toast for a download that knows where its file went: a click on it shows the
/// file in the file manager. Without a known path it is the plain success toast.
pub fn show_download_finished(window: &WebviewWindow, path: Option<PathBuf>) {
    let language = UiLanguage::system();
    let Some(path) = path else {
        show_toast(window, download_message(MessageType::Success, language));
        return;
    };
    if let Some(last) = window.app_handle().try_state::<LastDownload>() {
        if let Ok(mut slot) = last.0.lock() {
            *slot = Some(path);
        }
    }
    let message = download_message(MessageType::SuccessReveal, language);
    let script = format!(r#"pakeToast("{message}", "reveal_download");"#);
    if let Err(error) = window.eval(&script) {
        eprintln!("[Pake] Failed to show toast: {error}");
    }
}

/// Shows the notice of a download that did not finish, or that has just begun.
pub fn show_download_toast(window: &WebviewWindow, message_type: MessageType) {
    show_toast(window, download_message(message_type, UiLanguage::system()));
}

pub enum MessageType {
    Start,
    Success,
    SuccessReveal,
    Failure,
    DirectoryFailure,
}

/// The in-page notice for a download, in the interface language the menus use.
pub fn download_message(message_type: MessageType, language: UiLanguage) -> &'static str {
    use MessageType::*;
    match language {
        UiLanguage::English => match message_type {
            Start => "Downloading…",
            Success => "Downloaded",
            SuccessReveal => "Downloaded. Click to show it in its folder",
            Failure => "Download failed",
            DirectoryFailure => "Can't save to the download folder",
        },
        UiLanguage::SimplifiedChinese => match message_type {
            Start => "正在下载…",
            Success => "下载完成",
            SuccessReveal => "下载完成，点击打开所在文件夹",
            Failure => "下载失败",
            DirectoryFailure => "无法保存到下载文件夹",
        },
        UiLanguage::TraditionalChinese => match message_type {
            Start => "正在下載…",
            Success => "下載完成",
            SuccessReveal => "下載完成，點一下顯示檔案位置",
            Failure => "下載失敗",
            DirectoryFailure => "無法儲存到下載位置",
        },
        UiLanguage::German => match message_type {
            Start => "Wird geladen…",
            Success => "Download abgeschlossen",
            SuccessReveal => "Download abgeschlossen. Klicken, um den Ordner zu öffnen",
            Failure => "Download fehlgeschlagen",
            DirectoryFailure => "Sichern im Download-Ordner nicht möglich",
        },
        UiLanguage::French => match message_type {
            Start => "Téléchargement…",
            Success => "Téléchargement terminé",
            SuccessReveal => "Téléchargement terminé. Cliquez pour ouvrir le dossier",
            Failure => "Échec du téléchargement",
            DirectoryFailure => "Impossible d'enregistrer dans le dossier de téléchargement",
        },
    }
}

/// The words the injected find bar, Open URL prompt and copy notice show, handed to the page in
/// `pakeConfig.texts`: the page's own `navigator.language` can differ from the menus' language.
pub fn page_texts(language: UiLanguage) -> serde_json::Value {
    let [find, find_in_page, previous, next, close, none, open_url, copied] = match language {
        UiLanguage::English => [
            "Find",
            "Find in page",
            "Find Previous",
            "Find Next",
            "Close",
            "No results",
            "Enter the web address to open in this window",
            "Address copied",
        ],
        UiLanguage::SimplifiedChinese => [
            "查找",
            "在页面中查找",
            "查找上一个",
            "查找下一个",
            "关闭",
            "没有结果",
            "输入要在这个窗口打开的网址",
            "已复制网址",
        ],
        UiLanguage::TraditionalChinese => [
            "尋找",
            "在頁面中尋找",
            "尋找上一個",
            "尋找下一個",
            "關閉",
            "沒有結果",
            "輸入要在這個視窗開啟的網址",
            "已拷貝網址",
        ],
        UiLanguage::German => [
            "Suchen",
            "Auf der Seite suchen",
            "Vorheriges suchen",
            "Nächstes suchen",
            "Schließen",
            "Keine Ergebnisse",
            "Geben Sie die Webadresse ein, die in diesem Fenster geöffnet werden soll",
            "Adresse kopiert",
        ],
        UiLanguage::French => [
            "Rechercher",
            "Rechercher dans la page",
            "Rechercher le précédent",
            "Rechercher le suivant",
            "Fermer",
            "Aucun résultat",
            "Saisissez l'adresse web à ouvrir dans cette fenêtre",
            "Adresse copiée",
        ],
    };
    serde_json::json!({
        "find": find,
        "find_in_page": find_in_page,
        "find_previous": previous,
        "find_next": next,
        "close": close,
        "no_results": none,
        "open_url": open_url,
        "copied": copied,
    })
}

/// Language of the user's system interface, for native strings such as the
/// tray menu that the page's `navigator.language` cannot reach.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UiLanguage {
    English,
    SimplifiedChinese,
    TraditionalChinese,
    German,
    French,
}

impl UiLanguage {
    /// Classifies a BCP 47 tag (`zh-Hant-TW`, `de-DE`, `fr-CA`) or a POSIX locale (`zh_TW.UTF-8`).
    #[cfg_attr(windows, allow(dead_code))]
    pub fn from_tag(tag: &str) -> Self {
        let tag = tag.to_ascii_lowercase();
        let mut parts = tag.split(['-', '_', '.', '@']);
        match parts.next() {
            Some("zh") => {
                if parts.any(|part| matches!(part, "hant" | "tw" | "hk" | "mo")) {
                    UiLanguage::TraditionalChinese
                } else {
                    UiLanguage::SimplifiedChinese
                }
            }
            Some("de") => UiLanguage::German,
            Some("fr") => UiLanguage::French,
            _ => UiLanguage::English,
        }
    }

    /// Classifies a Windows LANGID from `GetUserDefaultUILanguage`.
    #[cfg(any(windows, test))]
    fn from_windows_langid(langid: u16) -> Self {
        const LANG_CHINESE: u16 = 0x04;
        const LANG_GERMAN: u16 = 0x07;
        const LANG_FRENCH: u16 = 0x0c;
        match langid & 0x3ff {
            LANG_CHINESE => {
                // Sublanguages 1, 3 and 5 are Taiwan, Hong Kong and Macao.
                match langid >> 10 {
                    0x01 | 0x03 | 0x05 => UiLanguage::TraditionalChinese,
                    _ => UiLanguage::SimplifiedChinese,
                }
            }
            LANG_GERMAN => UiLanguage::German,
            LANG_FRENCH => UiLanguage::French,
            _ => UiLanguage::English,
        }
    }

    /// Apps launched from Finder or Explorer carry no `LANG`, so macOS and
    /// Windows ask the system for the preferred interface language.
    pub fn system() -> Self {
        #[cfg(target_os = "macos")]
        {
            objc2_foundation::NSLocale::preferredLanguages()
                .firstObject()
                .map(|tag| UiLanguage::from_tag(&tag.to_string()))
                .unwrap_or(UiLanguage::English)
        }
        #[cfg(windows)]
        {
            use windows_sys::Win32::Globalization::GetUserDefaultUILanguage;
            UiLanguage::from_windows_langid(unsafe { GetUserDefaultUILanguage() })
        }
        #[cfg(not(any(target_os = "macos", windows)))]
        {
            ["LC_ALL", "LC_MESSAGES", "LANG"]
                .iter()
                .filter_map(|var| std::env::var(var).ok())
                .find(|value| !value.is_empty())
                .map(|value| UiLanguage::from_tag(&value))
                .unwrap_or(UiLanguage::English)
        }
    }

    #[cfg(test)]
    pub fn all() -> [UiLanguage; 5] {
        [
            UiLanguage::English,
            UiLanguage::SimplifiedChinese,
            UiLanguage::TraditionalChinese,
            UiLanguage::German,
            UiLanguage::French,
        ]
    }
}

/// Resolves the generated app's display name (`productName`), falling back to
/// `"Pake"` only when neither the Tauri config nor package metadata supplies one.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn app_product_name(app: &AppHandle) -> String {
    app.config()
        .product_name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
        .or_else(|| {
            let pkg = app.package_info().name.trim();
            (!pkg.is_empty() && !pkg.eq_ignore_ascii_case("pake")).then(|| pkg.to_owned())
        })
        .unwrap_or_else(|| "Pake".to_string())
}

pub fn clear_cache_confirm_text(
    language: UiLanguage,
) -> (&'static str, &'static str, &'static str, &'static str) {
    match language {
        UiLanguage::English => (
            "Clear Cache & Restart?",
            "This will clear cached data, cookies, and active sign-in sessions, then restart the app.",
            "Clear & Restart",
            "Cancel",
        ),
        UiLanguage::SimplifiedChinese => (
            "清除缓存并重启？",
            "这将清除缓存数据、Cookie 和当前登录状态，并重新启动应用。",
            "清除并重启",
            "取消",
        ),
        UiLanguage::TraditionalChinese => (
            "清除快取並重新啟動？",
            "這將會清除快取資料、Cookie 與目前的登入狀態，並重新啟動應用程式。",
            "清除並重新啟動",
            "取消",
        ),
        UiLanguage::German => (
            "Cache leeren und neu starten?",
            "Dadurch werden zwischengespeicherte Daten, Cookies und Ihre aktiven Anmeldungen gelöscht und die App neu gestartet.",
            "Leeren und neu starten",
            "Abbrechen",
        ),
        UiLanguage::French => (
            "Vider le cache et redémarrer ?",
            "Cela effacera les données en cache, les cookies et vos sessions actives, puis redémarrera l'application.",
            "Vider et redémarrer",
            "Annuler",
        ),
    }
}

/// Asks the user to confirm before wiping cookies and browsing data, then
/// clears every open webview's store and restarts the app.
pub fn confirm_clear_cache_and_restart(app_handle: &AppHandle) {
    let (title, message, confirm, cancel) = clear_cache_confirm_text(UiLanguage::system());

    #[cfg(target_os = "macos")]
    let confirmed = {
        use objc2::MainThreadMarker;
        use objc2_app_kit::{NSAlert, NSAlertFirstButtonReturn};
        use objc2_foundation::NSString;

        if let Some(mtm) = MainThreadMarker::new() {
            let alert = NSAlert::new(mtm);
            alert.setMessageText(&NSString::from_str(title));
            alert.setInformativeText(&NSString::from_str(message));
            alert.addButtonWithTitle(&NSString::from_str(confirm));
            let cancel_btn = alert.addButtonWithTitle(&NSString::from_str(cancel));
            cancel_btn.setKeyEquivalent(&NSString::from_str("\u{1b}"));
            alert.runModal() == NSAlertFirstButtonReturn
        } else {
            false
        }
    };

    #[cfg(target_os = "windows")]
    let confirmed = {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_YESNO,
        };
        let _ = (confirm, cancel);
        let wide_title: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();
        let wide_body: Vec<u16> = message.encode_utf16().chain(std::iter::once(0)).collect();
        let hwnd = app_handle
            .get_webview_window("pake")
            .and_then(|w| w.hwnd().ok())
            .map(|h| h.0)
            .unwrap_or(std::ptr::null_mut());
        let answer = unsafe {
            MessageBoxW(
                hwnd,
                wide_body.as_ptr(),
                wide_title.as_ptr(),
                MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2,
            )
        };
        answer == IDYES
    };

    #[cfg(target_os = "linux")]
    let confirmed = {
        use gtk::prelude::*;
        let dialog = gtk::MessageDialog::new(
            None::<&gtk::Window>,
            gtk::DialogFlags::MODAL,
            gtk::MessageType::Warning,
            gtk::ButtonsType::None,
            title,
        );
        dialog.set_secondary_text(Some(message));
        dialog.add_button(cancel, gtk::ResponseType::Reject);
        dialog.add_button(confirm, gtk::ResponseType::Accept);
        let accepted = dialog.run() == gtk::ResponseType::Accept;
        unsafe { dialog.destroy() };
        accepted
    };

    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    let confirmed = {
        let _ = (title, message, confirm, cancel);
        false
    };

    if !confirmed {
        return;
    }

    let mut cleared = false;
    for window in app_handle.webview_windows().values() {
        if window.clear_all_browsing_data().is_ok() {
            cleared = true;
        }
    }
    if cleared {
        app_handle.restart();
    }
}

pub fn sanitize_download_filename(filename: &str) -> String {
    let Some(candidate) = filename
        .rsplit(['/', '\\'])
        .find(|part| !part.trim().is_empty())
        .map(str::trim)
    else {
        return "download".to_string();
    };

    // A colon can retain a Windows drive prefix or alternate data stream even
    // after separators have been removed. Colons are ordinary names on Unix.
    if candidate == "."
        || candidate == ".."
        || (cfg!(target_os = "windows") && candidate.contains(':'))
    {
        "download".to_string()
    } else {
        candidate.to_string()
    }
}

/// Check if the file exists. If it does, append `-N` to the stem until a free
/// path is found, counting from 1 for the name that was asked for, so an
/// existing `report-2024.pdf` gives `report-2024-1.pdf`, not `report-2025.pdf`.
///
/// Robustness notes:
/// - Files without an extension are handled (we keep them extensionless).
/// - If the counter would overflow `u32::MAX` we fall back to the original
///   file_path so the caller never enters an infinite loop (regression guard
///   for #1183).
pub fn check_file_or_append(file_path: &str) -> String {
    let path = PathBuf::from(file_path);
    if !path.exists() {
        return path.to_string_lossy().into_owned();
    }

    let file_stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let extension = path.extension().map(|e| e.to_string_lossy().to_string());
    let parent_dir = path.parent().unwrap_or(Path::new(""));

    let mut counter: u32 = 1;
    loop {
        let new_file_stem = format!("{file_stem}-{counter}");
        let new_path = match &extension {
            Some(ext) => parent_dir.join(format!("{new_file_stem}.{ext}")),
            None => parent_dir.join(new_file_stem),
        };
        if !new_path.exists() {
            return new_path.to_string_lossy().into_owned();
        }
        let Some(next) = counter.checked_add(1) else {
            return file_path.to_string();
        };
        counter = next;
    }
}

/// Whether a window enters full screen as it is shown: only when the app is set to
/// start in full screen, only on the window's first show, and not when it already is.
#[cfg(any(target_os = "macos", test))]
pub fn enters_fullscreen_on_show(configured: bool, first_show: bool, fullscreen_now: bool) -> bool {
    configured && first_show && !fullscreen_now
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEMP_PATH_COUNTER: AtomicU64 = AtomicU64::new(0);

    fn temp_path(name: &str) -> PathBuf {
        let mut dir = std::env::temp_dir();
        let unique = TEMP_PATH_COUNTER.fetch_add(1, Ordering::Relaxed);
        dir.push(format!(
            "pake-util-test-{}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0),
            unique
        ));
        fs::create_dir_all(&dir).unwrap();
        dir.push(name);
        dir
    }

    #[test]
    fn title_bar_color_round_trips_and_rejects_anything_else() {
        let path = temp_path("state/title-bar-color.txt");
        assert_eq!(read_title_bar_color(&path), None);
        write_title_bar_color(&path, (17, 24, 39)).unwrap();
        assert_eq!(read_title_bar_color(&path), Some((17, 24, 39)));
        assert_eq!(parse_title_bar_color(" 255, 0 ,8\n"), Some((255, 0, 8)));
        for value in ["", "1,2", "1,2,3,4", "256,0,0", "-1,0,0", "a,b,c", "1,,3"] {
            assert_eq!(parse_title_bar_color(value), None, "{value:?}");
        }
        fs::remove_dir_all(path.parent().unwrap().parent().unwrap()).unwrap();
    }

    #[test]
    fn a_window_enters_configured_full_screen_only_on_its_first_show() {
        assert!(enters_fullscreen_on_show(true, true, false));
        // Hidden and shown again after the user left full screen: stays out.
        assert!(!enters_fullscreen_on_show(true, false, false));
        // Restored full screen by the window state plugin: nothing to do.
        assert!(!enters_fullscreen_on_show(true, true, true));
        assert!(!enters_fullscreen_on_show(false, true, false));
    }

    #[test]
    fn a_window_taller_than_the_work_area_fits_inside_it() {
        // The tablet preset on a 1440x900 MacBook Air with the Dock shown.
        assert_eq!(
            fit_to_work_area(820.0, 1180.0, Some((1440.0, 875.0)), 32.0),
            (820.0, 843.0)
        );
        assert_eq!(
            fit_to_work_area(1200.0, 780.0, Some((1440.0, 875.0)), 32.0),
            (1200.0, 780.0)
        );
        assert_eq!(
            fit_to_work_area(3000.0, 780.0, Some((1440.0, 875.0)), 32.0),
            (1440.0, 780.0)
        );
        assert_eq!(fit_to_work_area(820.0, 1180.0, None, 32.0), (820.0, 1180.0));
        assert_eq!(
            fit_to_work_area(820.0, 1180.0, Some((0.0, 0.0)), 32.0),
            (820.0, 1180.0)
        );
    }

    #[test]
    fn last_url_round_trip_preserves_full_address() {
        let path = temp_path("state/last-url.txt");
        assert_eq!(read_last_url(&path).unwrap(), None);
        for address in [
            "https://acme.example/projects/42?view=board#activity",
            "https://login.example/callback?code=example#result",
        ] {
            let url = tauri::Url::parse(address).unwrap();
            write_last_url(&path, &url).unwrap();
            assert_eq!(read_last_url(&path).unwrap(), Some(url));
        }
        write_last_url(&path, &tauri::Url::parse("about:blank").unwrap()).unwrap();
        assert!(read_last_url(&path).unwrap().is_some());
        std::fs::write(&path, "invalid URL").unwrap();
        assert_eq!(read_last_url(&path).unwrap(), None);
        fs::remove_dir_all(path.parent().unwrap().parent().unwrap()).unwrap();
    }

    #[test]
    fn expand_download_dir_preserves_absolute_paths_without_home() {
        let absolute = temp_path("My Downloads");
        assert_eq!(
            expand_download_dir(absolute.to_str().unwrap(), None).unwrap(),
            absolute
        );
        fs::remove_dir_all(absolute.parent().unwrap()).unwrap();
    }

    #[test]
    fn expand_download_dir_uses_runtime_home() {
        let home = temp_path("home");
        assert_eq!(
            expand_download_dir("~/Documents/My App", Some(&home)).unwrap(),
            home.join("Documents/My App")
        );
        assert_eq!(expand_download_dir("~", Some(&home)).unwrap(), home);
        assert!(expand_download_dir("~/Downloads", None).is_err());
        fs::remove_dir_all(home.parent().unwrap()).unwrap();
    }

    #[test]
    fn expand_download_dir_rejects_home_replacement() {
        let home = temp_path("home");
        assert!(expand_download_dir("~//tmp", Some(&home)).is_err());
        #[cfg(target_os = "windows")]
        for value in ["~/C:\\other", "~/C:other", "~/\\other"] {
            assert!(
                expand_download_dir(value, Some(&home)).is_err(),
                "accepted {value}"
            );
        }
        fs::remove_dir_all(home.parent().unwrap()).unwrap();
    }

    #[test]
    fn expand_download_dir_rejects_relative_and_nul_paths() {
        for value in [
            "downloads",
            "./downloads",
            "~alice/downloads",
            "~/bad\0path",
        ] {
            assert!(
                expand_download_dir(value, None).is_err(),
                "accepted {value}"
            );
        }
    }

    #[test]
    fn check_file_or_append_returns_input_when_missing() {
        let path = temp_path("ghost.txt");
        let resolved = check_file_or_append(path.to_str().unwrap());
        assert_eq!(resolved, path.to_string_lossy());
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn check_file_or_append_increments_suffix() {
        let path = temp_path("dup.txt");
        fs::write(&path, b"existing").unwrap();
        let resolved = check_file_or_append(path.to_str().unwrap());
        assert!(resolved.ends_with("dup-1.txt"), "got {resolved}");
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn check_file_or_append_handles_files_without_extension() {
        let path = temp_path("README");
        fs::write(&path, b"existing").unwrap();
        let resolved = check_file_or_append(path.to_str().unwrap());
        assert!(resolved.ends_with("README-1"), "got {resolved}");
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn check_file_or_append_keeps_a_number_that_ends_the_name() {
        let path = temp_path("report-2024.pdf");
        fs::write(&path, b"existing").unwrap();
        let first = check_file_or_append(path.to_str().unwrap());
        assert!(first.ends_with("report-2024-1.pdf"), "got {first}");
        fs::write(&first, b"existing").unwrap();
        let second = check_file_or_append(path.to_str().unwrap());
        assert!(second.ends_with("report-2024-2.pdf"), "got {second}");
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn check_file_or_append_does_not_panic_on_huge_suffix() {
        let path = temp_path(&format!("huge-{}.txt", u32::MAX));
        fs::write(&path, b"existing").unwrap();
        let resolved = check_file_or_append(path.to_str().unwrap());
        assert!(resolved.contains("huge-"));
        let _ = fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn sanitize_download_filename_keeps_plain_names() {
        assert_eq!(sanitize_download_filename("report.pdf"), "report.pdf");
        assert_eq!(sanitize_download_filename(" report.pdf "), "report.pdf");
    }

    #[test]
    fn sanitize_download_filename_takes_the_final_path_segment() {
        assert_eq!(
            sanitize_download_filename("../../private/report.pdf"),
            "report.pdf"
        );
        assert_eq!(
            sanitize_download_filename("..\\private\\report.pdf"),
            "report.pdf"
        );
        assert_eq!(
            sanitize_download_filename("nested/path/archive.tar.gz"),
            "archive.tar.gz"
        );
    }

    #[test]
    fn sanitize_download_filename_falls_back_for_empty_or_parent_segments() {
        for filename in ["", "   ", "/", "\\", ".", "..", "../..", "..\\.."] {
            assert_eq!(
                sanitize_download_filename(filename),
                "download",
                "{filename}"
            );
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn sanitize_download_filename_rejects_windows_drive_prefixes_and_streams() {
        for filename in [
            "C:payload.txt",
            "C:",
            "report.txt:payload",
            "..\\D:payload.txt",
        ] {
            assert_eq!(
                sanitize_download_filename(filename),
                "download",
                "{filename}"
            );
        }
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn sanitize_download_filename_preserves_colons_on_unix() {
        assert_eq!(
            sanitize_download_filename("report-14:30.txt"),
            "report-14:30.txt"
        );
    }

    #[test]
    fn page_notices_and_texts_are_there_in_all_five_languages() {
        let english = page_texts(UiLanguage::English);
        for language in UiLanguage::all() {
            for message_type in [
                MessageType::Start,
                MessageType::Success,
                MessageType::SuccessReveal,
                MessageType::Failure,
                MessageType::DirectoryFailure,
            ] {
                let message = download_message(message_type, language);
                assert!(!message.is_empty());
                // show_toast puts it between double quotes in a script.
                assert!(!message.contains(['"', '\\', '\n']), "{message}");
            }
            let texts = page_texts(language);
            for (key, value) in english.as_object().unwrap() {
                let text = texts[key].as_str().unwrap();
                assert!(!text.is_empty(), "{language:?} {key}");
                if language != UiLanguage::English {
                    assert_ne!(text, value.as_str().unwrap(), "{language:?} {key}");
                }
            }
        }
    }

    #[test]
    fn ui_language_reads_bcp47_and_posix_tags() {
        for tag in ["en", "en-US", "ja_JP.UTF-8", "es-ES", "zhx", ""] {
            assert_eq!(UiLanguage::from_tag(tag), UiLanguage::English, "{tag}");
        }
        for tag in ["zh", "zh-Hans", "zh-Hans-CN", "zh_CN.UTF-8", "zh-SG"] {
            assert_eq!(
                UiLanguage::from_tag(tag),
                UiLanguage::SimplifiedChinese,
                "{tag}"
            );
        }
        for tag in [
            "zh-Hant",
            "zh-Hant-HK",
            "zh-TW",
            "zh_TW.UTF-8",
            "zh_HK",
            "zh-MO",
        ] {
            assert_eq!(
                UiLanguage::from_tag(tag),
                UiLanguage::TraditionalChinese,
                "{tag}"
            );
        }
        for tag in ["de", "de-DE", "de_AT.UTF-8", "de-CH"] {
            assert_eq!(UiLanguage::from_tag(tag), UiLanguage::German, "{tag}");
        }
        for tag in ["fr", "fr-FR", "fr_CA.UTF-8", "fr-BE"] {
            assert_eq!(UiLanguage::from_tag(tag), UiLanguage::French, "{tag}");
        }
    }

    #[test]
    fn ui_language_reads_windows_langids() {
        assert_eq!(UiLanguage::from_windows_langid(0x0409), UiLanguage::English);
        assert_eq!(UiLanguage::from_windows_langid(0x0411), UiLanguage::English);
        assert_eq!(
            UiLanguage::from_windows_langid(0x0804),
            UiLanguage::SimplifiedChinese
        );
        assert_eq!(
            UiLanguage::from_windows_langid(0x1004),
            UiLanguage::SimplifiedChinese
        );
        for traditional in [0x0404, 0x0C04, 0x1404] {
            assert_eq!(
                UiLanguage::from_windows_langid(traditional),
                UiLanguage::TraditionalChinese
            );
        }
        for german in [0x0407, 0x0807, 0x0C07] {
            assert_eq!(UiLanguage::from_windows_langid(german), UiLanguage::German);
        }
        for french in [0x040C, 0x0C0C, 0x080C] {
            assert_eq!(UiLanguage::from_windows_langid(french), UiLanguage::French);
        }
    }

    #[test]
    fn clear_cache_confirmation_is_localized_in_all_five_languages() {
        for language in UiLanguage::all() {
            let (title, body, confirm, cancel) = clear_cache_confirm_text(language);
            assert!(!title.is_empty());
            assert!(!body.is_empty());
            assert!(!confirm.is_empty());
            assert!(!cancel.is_empty());
            assert_ne!(confirm, cancel);
        }
    }

    fn compiled_configs() -> (PakeConfig, Config) {
        (
            serde_json::from_str(include_str!("../pake.json")).unwrap(),
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap(),
        )
    }

    fn snapshot(pake: &PakeConfig, tauri: &Config) -> (serde_json::Value, serde_json::Value) {
        (
            serde_json::to_value(pake).unwrap(),
            serde_json::to_value(tauri).unwrap(),
        )
    }

    fn runtime_dir(files: &[(&str, &str)]) -> PathBuf {
        let dir = temp_path(RUNTIME_DIR);
        fs::create_dir_all(&dir).unwrap();
        for (name, contents) in files {
            fs::write(dir.join(name), contents).unwrap();
        }
        dir
    }

    const RUNTIME_APP: &str = r#"{"identifier":"com.pake.a1b2c3","productName":"Runtime Probe"}"#;

    #[cfg(target_os = "macos")]
    #[test]
    fn runtime_dir_lives_in_bundle_resources_on_macos() {
        assert_eq!(
            runtime_dir_for_exe(Path::new("/Applications/Probe.app/Contents/MacOS/pake")),
            Some(PathBuf::from(
                "/Applications/Probe.app/Contents/Resources/pake-runtime"
            ))
        );
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn runtime_dir_lives_next_to_executable() {
        let exe = temp_path("pake");
        assert_eq!(
            runtime_dir_for_exe(&exe),
            Some(exe.parent().unwrap().join("pake-runtime"))
        );
    }

    #[test]
    fn absent_runtime_override_keeps_compiled_configs() {
        let (pake, tauri) = compiled_configs();
        let expected = snapshot(&pake, &tauri);

        let (pake, tauri) = apply_runtime_override(pake, tauri, None).unwrap();
        assert!(!pake.runtime_app);
        assert_eq!(snapshot(&pake, &tauri), expected);

        // A directory without pake.json is not a runtime app, even with app.json.
        let dir = runtime_dir(&[("app.json", RUNTIME_APP), ("custom.js", "x")]);
        let (pake, tauri) = apply_runtime_override(pake, tauri, Some(&dir)).unwrap();
        assert!(!pake.runtime_app);
        assert!(pake.runtime_custom_js.is_none());
        assert_eq!(snapshot(&pake, &tauri), expected);

        let missing = dir.join("missing");
        let (pake, tauri) = apply_runtime_override(pake, tauri, Some(&missing)).unwrap();
        assert!(!pake.runtime_app);
        assert_eq!(snapshot(&pake, &tauri), expected);
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    #[test]
    fn runtime_override_serves_a_local_window_from_its_site_folder() {
        let mut runtime: serde_json::Value =
            serde_json::from_str(include_str!("../pake.json")).unwrap();
        runtime["windows"][0]["url_type"] = "local".into();
        runtime["windows"][0]["url"] = "tool.html".into();
        let dir = runtime_dir(&[
            ("pake.json", &runtime.to_string()),
            ("app.json", RUNTIME_APP),
        ]);

        // No site folder, or one without the entry file, is an error rather
        // than a window showing the template's own assets.
        let (pake, tauri) = compiled_configs();
        let error = apply_runtime_override(pake, tauri, Some(&dir)).unwrap_err();
        assert!(error.contains("tool.html"), "{error}");
        fs::create_dir_all(dir.join("site")).unwrap();
        let (pake, tauri) = compiled_configs();
        assert!(apply_runtime_override(pake, tauri, Some(&dir)).is_err());

        fs::write(dir.join("site/tool.html"), "<p>tool</p>").unwrap();
        let (pake, tauri) = compiled_configs();
        let (pake, _) = apply_runtime_override(pake, tauri, Some(&dir)).unwrap();
        assert_eq!(pake.runtime_site, Some(dir.join("site")));
        assert!(!pake.windows[0].remembers_last_url());

        // The entry must stay inside the folder.
        runtime["windows"][0]["url"] = "../app.json".into();
        fs::write(dir.join("pake.json"), runtime.to_string()).unwrap();
        let (pake, tauri) = compiled_configs();
        assert!(apply_runtime_override(pake, tauri, Some(&dir)).is_err());

        // A web window ignores a site folder.
        runtime["windows"][0]["url_type"] = "web".into();
        runtime["windows"][0]["url"] = "https://example.com".into();
        fs::write(dir.join("pake.json"), runtime.to_string()).unwrap();
        let (pake, tauri) = compiled_configs();
        let (pake, _) = apply_runtime_override(pake, tauri, Some(&dir)).unwrap();
        assert!(pake.runtime_site.is_none());
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    #[test]
    fn runtime_override_replaces_config_identity_script_and_tray() {
        let mut runtime: serde_json::Value =
            serde_json::from_str(include_str!("../pake.json")).unwrap();
        runtime["windows"][0]["url"] = "https://example.com/app".into();
        runtime["system_tray_path"] = "tray.png".into();
        // Optional fields fall back to their serde defaults.
        for key in ["password_autosave", "new_window", "enable_find"] {
            runtime["windows"][0].as_object_mut().unwrap().remove(key);
        }
        runtime.as_object_mut().unwrap().remove("download_dir");
        let dir = runtime_dir(&[
            ("pake.json", &runtime.to_string()),
            ("app.json", RUNTIME_APP),
            ("custom.js", "document.documentElement.dataset.probe = '1';"),
        ]);

        let (pake, tauri) = compiled_configs();
        let (pake, tauri) = apply_runtime_override(pake, tauri, Some(&dir)).unwrap();
        assert!(pake.runtime_app);
        assert_eq!(tauri.identifier, "com.pake.a1b2c3");
        assert_eq!(tauri.product_name.as_deref(), Some("Runtime Probe"));
        assert_eq!(pake.windows[0].url, "https://example.com/app");
        assert_eq!(pake.windows[0].zoom, 100);
        assert!(!pake.windows[0].enable_find);
        assert!(pake.download_dir.is_empty());
        assert_eq!(
            pake.runtime_custom_js.as_deref(),
            Some("document.documentElement.dataset.probe = '1';")
        );
        assert_eq!(PathBuf::from(&pake.system_tray_path), dir.join("tray.png"));

        // Absolute tray paths and a missing custom.js stay as written.
        let absolute = dir.join("elsewhere.png");
        runtime["system_tray_path"] = absolute.to_string_lossy().into_owned().into();
        fs::write(dir.join("pake.json"), runtime.to_string()).unwrap();
        fs::remove_file(dir.join("custom.js")).unwrap();
        let (pake, tauri) = compiled_configs();
        let (pake, _) = apply_runtime_override(pake, tauri, Some(&dir)).unwrap();
        assert_eq!(PathBuf::from(&pake.system_tray_path), absolute);
        assert!(pake.runtime_custom_js.is_none());
        // No extensions folder, or one without a manifest in it, changes nothing.
        assert!(pake.runtime_extensions.is_none());
        fs::create_dir_all(dir.join("extensions/empty")).unwrap();
        assert!(runtime_extensions(&dir).is_none());

        fs::create_dir_all(dir.join("extensions/dark-reader")).unwrap();
        fs::write(dir.join("extensions/dark-reader/manifest.json"), "{}").unwrap();
        let (pake, tauri) = compiled_configs();
        let (pake, _) = apply_runtime_override(pake, tauri, Some(&dir)).unwrap();
        if cfg!(target_os = "linux") {
            assert!(pake.runtime_extensions.is_none());
        } else {
            assert_eq!(pake.runtime_extensions, Some(dir.join("extensions")));
        }
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    #[test]
    fn invalid_runtime_override_is_an_error() {
        let pake_json = include_str!("../pake.json");
        for files in [
            vec![("pake.json", pake_json)],
            vec![("pake.json", "{"), ("app.json", RUNTIME_APP)],
            vec![
                ("pake.json", r#"{"windows":[]}"#),
                ("app.json", RUNTIME_APP),
            ],
            vec![
                ("pake.json", pake_json),
                ("app.json", r#"{"identifier":"x"}"#),
            ],
            vec![
                ("pake.json", pake_json),
                ("app.json", r#"{"identifier":" ","productName":"Probe"}"#),
            ],
            vec![
                ("pake.json", pake_json),
                (
                    "app.json",
                    r#"{"identifier":"com.pake/../x","productName":"Probe"}"#,
                ),
            ],
            vec![
                ("pake.json", pake_json),
                (
                    "app.json",
                    r#"{"identifier":"com pake","productName":"Probe"}"#,
                ),
            ],
        ] {
            let dir = runtime_dir(&files);
            let (pake, tauri) = compiled_configs();
            assert!(
                apply_runtime_override(pake, tauri, Some(&dir)).is_err(),
                "expected an error for {files:?}"
            );
            fs::remove_dir_all(dir.parent().unwrap()).unwrap();
        }
    }

    #[test]
    fn data_dir_follows_product_name_for_cli_and_identifier_for_runtime() {
        let (pake, tauri) = compiled_configs();
        let cli_name = tauri.product_name.clone().unwrap();
        let (pake, tauri) = apply_runtime_override(pake, tauri, None).unwrap();
        assert_eq!(data_dir_name(&pake, &tauri), cli_name);

        let mut nameless = tauri.clone();
        nameless.product_name = None;
        assert_eq!(data_dir_name(&pake, &nameless), "pake");

        let dir = runtime_dir(&[
            ("pake.json", include_str!("../pake.json")),
            ("app.json", RUNTIME_APP),
        ]);
        let (pake, tauri) = apply_runtime_override(pake, tauri, Some(&dir)).unwrap();
        assert_eq!(data_dir_name(&pake, &tauri), "com.pake.a1b2c3");
        fs::remove_dir_all(dir.parent().unwrap()).unwrap();
    }

    #[test]
    fn identifiers_follow_the_cli_rule() {
        for id in ["com.pake.a1b2c3", "com.example.app-2", "a1"] {
            assert!(is_valid_identifier(id), "{id}");
        }
        let too_long = format!("a{}", "b".repeat(128));
        for id in [
            "",
            "1abc",
            "com.pake.",
            "com pake",
            "com/pake",
            "..x",
            too_long.as_str(),
        ] {
            assert!(!is_valid_identifier(id), "{id}");
        }
    }

    #[test]
    fn macos_keeps_webkits_own_fullscreen_instead_of_the_polyfill() {
        // Under the polyfill YouTube's button made the window full screen and
        // left the video a small box. The script must read the engine's answer
        // and leave before it marks itself installed or replaces anything. It
        // is read here, not in window.rs, which a source test holds to naming
        // the script once, where it is injected.
        let script = include_str!("inject/fullscreen.js").replace("\r\n", "\n");
        let asks = script
            .find("function engineHasFullscreen() {")
            .expect("the script asks the engine first");
        let mac_only = script[asks..]
            .find("if (!/^Mac/.test(navigator.platform || \"\")) return false;")
            .expect("only a Mac's engine is trusted with it");
        let leaves = script
            .find("if (engineHasFullscreen()) return;")
            .expect("the polyfill stays out where the engine has fullscreen");
        let installs = script
            .find("window.__PAKE_FULLSCREEN_POLYFILL__ = true;")
            .expect("the polyfill marks itself installed");
        assert!(mac_only < 200);
        assert!(asks < leaves && leaves < installs);
    }
}
