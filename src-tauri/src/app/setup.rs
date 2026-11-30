use crate::app::window::{
    hide_all_app_windows, open_additional_window_safe, show_all_app_windows, toggle_all_app_windows,
};
use crate::cancel_startup_reveal;
use crate::util::{confirm_clear_cache_and_restart, UiLanguage};
use std::str::FromStr;
#[cfg(target_os = "macos")]
use std::sync::atomic::Ordering;
use std::sync::{atomic::AtomicBool, Arc, Mutex};
use std::time::{Duration, Instant};
#[cfg(target_os = "windows")]
use tauri::menu::SubmenuBuilder;
#[cfg(not(target_os = "macos"))]
use tauri::menu::{CheckMenuItemBuilder, PredefinedMenuItem};
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

#[cfg(target_os = "windows")]
const TRAY_EXTENSION_ITEM_PREFIX: &str = "tray_extension_settings:";

#[cfg_attr(target_os = "macos", allow(dead_code))]
struct TrayLabels {
    new_window: &'static str,
    show_or_hide: &'static str,
    hide: &'static str,
    show: &'static str,
    always_on_top: &'static str,
    extensions: &'static str,
    clear_cache_restart: &'static str,
    quit: &'static str,
}

impl TrayLabels {
    fn for_language(language: UiLanguage) -> Self {
        match language {
            UiLanguage::English => TrayLabels {
                new_window: "New Window",
                show_or_hide: "Show / Hide",
                hide: "Hide",
                show: "Show",
                always_on_top: "Always on Top",
                extensions: "Extensions",
                clear_cache_restart: "Clear Cache & Restart…",
                quit: "Quit",
            },
            UiLanguage::SimplifiedChinese => TrayLabels {
                new_window: "新建窗口",
                show_or_hide: "显示 / 隐藏",
                hide: "隐藏",
                show: "显示",
                always_on_top: "窗口置顶",
                extensions: "扩展",
                clear_cache_restart: "清除缓存并重启…",
                quit: "退出",
            },
            UiLanguage::TraditionalChinese => TrayLabels {
                new_window: "新增視窗",
                show_or_hide: "顯示 / 隱藏",
                hide: "隱藏",
                show: "顯示",
                always_on_top: "視窗置頂",
                extensions: "擴充功能",
                clear_cache_restart: "清除快取並重新啟動…",
                quit: "結束",
            },
            UiLanguage::German => TrayLabels {
                new_window: "Neues Fenster",
                show_or_hide: "Ein- / Ausblenden",
                hide: "Ausblenden",
                show: "Einblenden",
                always_on_top: "Immer im Vordergrund",
                extensions: "Erweiterungen",
                clear_cache_restart: "Cache leeren und neu starten…",
                quit: "Beenden",
            },
            UiLanguage::French => TrayLabels {
                new_window: "Nouvelle fenêtre",
                show_or_hide: "Afficher / Masquer",
                hide: "Masquer",
                show: "Afficher",
                always_on_top: "Toujours au premier plan",
                extensions: "Extensions",
                clear_cache_restart: "Vider le cache et redémarrer…",
                quit: "Quitter",
            },
        }
    }
}

/// Computes the top-left position centering a menu-bar companion window
/// horizontally beneath its tray icon `rect`, clamped inside the monitor's
/// visible `work_area`.
#[cfg(any(target_os = "macos", test))]
fn companion_window_position(
    tray_pos: (f64, f64),
    tray_size: (f64, f64),
    win_size: (f64, f64),
    work_pos: (f64, f64),
    work_size: (f64, f64),
    gap: f64,
) -> (i32, i32) {
    let (tray_x, tray_y) = tray_pos;
    let (tray_w, tray_h) = tray_size;
    let (win_w, win_h) = win_size;
    let (work_x, work_y) = work_pos;
    let (work_w, work_h) = work_size;

    let centered_x = tray_x + (tray_w - win_w) * 0.5;
    let below_y = (tray_y + tray_h + gap).max(work_y);

    let max_x = (work_x + work_w - win_w).max(work_x);
    let max_y = (work_y + work_h - win_h).max(work_y);

    let clamped_x = centered_x.clamp(work_x, max_x).round() as i32;
    let clamped_y = below_y.clamp(work_y, max_y).round() as i32;
    (clamped_x, clamped_y)
}

#[cfg(target_os = "macos")]
fn position_companion_window_under_tray(app: &AppHandle, rect: tauri::Rect) {
    static POSITIONED_ONCE: AtomicBool = AtomicBool::new(false);

    let Some(window) = app.get_webview_window("pake") else {
        return;
    };
    let Ok(win_size) = window.outer_size() else {
        return;
    };
    let scale_hint = window.scale_factor().unwrap_or(2.0);
    let tray_pos = rect.position.to_physical::<f64>(scale_hint);
    let tray_size = rect.size.to_physical::<f64>(scale_hint);
    if tray_size.width <= 0.0 && tray_size.height <= 0.0 {
        return;
    }

    let tray_center_x = tray_pos.x + tray_size.width * 0.5;
    let tray_center_y = tray_pos.y + tray_size.height * 0.5;
    let monitor = app
        .available_monitors()
        .ok()
        .and_then(|monitors| {
            monitors.into_iter().find(|m| {
                let pos = m.position();
                let size = m.size();
                tray_center_x >= f64::from(pos.x)
                    && tray_center_x < f64::from(pos.x) + f64::from(size.width)
                    && tray_center_y >= f64::from(pos.y)
                    && tray_center_y < f64::from(pos.y) + f64::from(size.height)
            })
        })
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());

    let Some(monitor) = monitor else {
        return;
    };
    let scale = monitor.scale_factor();
    let tray_pos = rect.position.to_physical::<f64>(scale);
    let tray_size = rect.size.to_physical::<f64>(scale);
    let work = monitor.work_area();

    let first_show = !POSITIONED_ONCE.swap(true, Ordering::Relaxed);
    let near_menu_bar = window
        .outer_position()
        .map(|pos| {
            let same_monitor = f64::from(pos.x) >= f64::from(work.position.x)
                && f64::from(pos.x) < f64::from(work.position.x) + f64::from(work.size.width);
            !same_monitor || f64::from(pos.y - work.position.y) <= 80.0 * scale
        })
        .unwrap_or(true);

    if !first_show && !near_menu_bar {
        return;
    }

    let (x, y) = companion_window_position(
        (tray_pos.x, tray_pos.y),
        (tray_size.width, tray_size.height),
        (f64::from(win_size.width), f64::from(win_size.height)),
        (f64::from(work.position.x), f64::from(work.position.y)),
        (f64::from(work.size.width), f64::from(work.size.height)),
        6.0 * scale,
    );
    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
}

pub fn set_system_tray(
    app: &AppHandle,
    show_system_tray: bool,
    tray_icon_path: &str,
    _init_fullscreen: bool,
    allow_multi_window: bool,
    startup_revealed: Arc<AtomicBool>,
    left_click_toggles_window: bool,
) -> tauri::Result<()> {
    if !show_system_tray {
        app.remove_tray_by_id("pake-tray");
        return Ok(());
    }

    // Menu events are broadcast to every handler in Tauri v2, so the tray item
    // must not share the "new_window" id with the app menu accelerator
    // (Cmd/Ctrl+N), or one click opens two windows.
    let labels = TrayLabels::for_language(UiLanguage::system());
    let new_window = MenuItemBuilder::with_id("tray_new_window", labels.new_window).build(app)?;
    let hide_app = MenuItemBuilder::with_id("hide_app", labels.hide).build(app)?;
    let show_app = MenuItemBuilder::with_id("show_app", labels.show).build(app)?;
    let quit = MenuItemBuilder::with_id("quit", labels.quit).build(app)?;

    #[cfg(target_os = "macos")]
    let (menu, always_on_top_item): (_, Option<tauri::menu::CheckMenuItem<tauri::Wry>>) = {
        let built = if allow_multi_window {
            MenuBuilder::new(app)
                .items(&[&new_window, &hide_app, &show_app, &quit])
                .build()?
        } else {
            MenuBuilder::new(app)
                .items(&[&hide_app, &show_app, &quit])
                .build()?
        };
        (built, None)
    };

    #[cfg(not(target_os = "macos"))]
    let (menu, always_on_top_item) = {
        let initial_on_top = app
            .get_webview_window("pake")
            .and_then(|w| w.is_always_on_top().ok())
            .or_else(|| {
                app.try_state::<crate::app::window::MultiWindowState>()
                    .and_then(|s| s.pake_config.windows.first().map(|w| w.always_on_top))
            })
            .unwrap_or(false);

        let toggle_window =
            MenuItemBuilder::with_id("tray_toggle_window", labels.show_or_hide).build(app)?;
        let always_on_top =
            CheckMenuItemBuilder::with_id("tray_always_on_top", labels.always_on_top)
                .checked(initial_on_top)
                .build(app)?;
        let clear_cache =
            MenuItemBuilder::with_id("tray_clear_cache_restart", labels.clear_cache_restart)
                .build(app)?;
        let sep_first = PredefinedMenuItem::separator(app)?;
        let sep_last = PredefinedMenuItem::separator(app)?;

        #[cfg(target_os = "windows")]
        let extensions_submenu = app
            .try_state::<crate::app::window::MultiWindowState>()
            .and_then(|state| state.pake_config.runtime_extensions.clone())
            .map(|dir| crate::app::extensions::installed(&dir))
            .filter(|list| list.iter().any(|ext| ext.page.is_some()))
            .and_then(|list| {
                let mut builder = SubmenuBuilder::new(app, labels.extensions);
                for ext in list.into_iter().filter(|ext| ext.page.is_some()) {
                    let item = MenuItemBuilder::with_id(
                        format!("{TRAY_EXTENSION_ITEM_PREFIX}{}", ext.id),
                        ext.name,
                    )
                    .build(app)
                    .ok()?;
                    builder = builder.item(&item);
                }
                builder.build().ok()
            });

        let mut builder = MenuBuilder::new(app);
        if allow_multi_window {
            builder = builder.item(&new_window);
        }
        builder = builder.items(&[
            &toggle_window,
            &hide_app,
            &show_app,
            &sep_first,
            &always_on_top,
        ]);
        #[cfg(target_os = "windows")]
        if let Some(submenu) = &extensions_submenu {
            builder = builder.item(submenu);
        }
        let built = builder.items(&[&clear_cache, &sep_last, &quit]).build()?;
        (built, Some(always_on_top))
    };

    app.app_handle().remove_tray_by_id("pake-tray");

    let menu_revealed = startup_revealed.clone();
    let click_revealed = startup_revealed;
    let mut tray_builder = TrayIconBuilder::new()
        .menu(&menu)
        // A menu-bar-only Mac app has no Dock icon, so its menu bar icon is the
        // way back to the window: a left click toggles the window there, as it
        // does on Windows, and the menu moves to a right click.
        .show_menu_on_left_click(!left_click_toggles_window)
        .on_menu_event(move |app, event| {
            let id = event.id().as_ref();
            #[cfg(target_os = "windows")]
            if let Some(ext_id) = id.strip_prefix(TRAY_EXTENSION_ITEM_PREFIX) {
                crate::app::extensions::open_page(app, ext_id);
                return;
            }
            match id {
                "tray_new_window" => {
                    open_additional_window_safe(app);
                }
                "tray_toggle_window" => {
                    cancel_startup_reveal(&menu_revealed);
                    toggle_all_app_windows(app, _init_fullscreen);
                }
                "hide_app" => {
                    // Hide every webview (main + multi-window clones), not only "pake".
                    cancel_startup_reveal(&menu_revealed);
                    hide_all_app_windows(app);
                }
                "show_app" => {
                    cancel_startup_reveal(&menu_revealed);
                    show_all_app_windows(app, _init_fullscreen);
                }
                "tray_always_on_top" => {
                    let windows = app.webview_windows();
                    let next = !windows
                        .get("pake")
                        .or_else(|| windows.values().next())
                        .and_then(|w| w.is_always_on_top().ok())
                        .unwrap_or(false);
                    for window in windows.values() {
                        let _ = window.set_always_on_top(next);
                    }
                    if let Some(item) = &always_on_top_item {
                        let _ = item.set_checked(next);
                    }
                }
                "tray_clear_cache_restart" => {
                    confirm_clear_cache_and_restart(app);
                }
                "quit" => {
                    let flags = if _init_fullscreen {
                        StateFlags::all()
                    } else {
                        StateFlags::all() & !StateFlags::FULLSCREEN
                    };
                    let _ = app.save_window_state(flags);
                    app.exit(0);
                }
                _ => (),
            }
        })
        .on_tray_icon_event(move |tray, event| {
            if let TrayIconEvent::Click {
                button,
                button_state,
                rect,
                ..
            } = event
            {
                // Windows emits Click twice per physical click (Down then Up).
                // Reacting to both runs the toggle twice, so a hidden window is
                // shown and immediately re-hidden and the tray looks dead (#1343).
                if button == MouseButton::Left && button_state == MouseButtonState::Up {
                    // Any tray toggle claims visibility control from startup reveal.
                    cancel_startup_reveal(&click_revealed);
                    #[cfg(target_os = "macos")]
                    if left_click_toggles_window
                        && !crate::app::window::any_app_window_visible(tray.app_handle())
                    {
                        position_companion_window_under_tray(tray.app_handle(), rect);
                    }
                    #[cfg(not(target_os = "macos"))]
                    let _ = rect;
                    toggle_all_app_windows(tray.app_handle(), _init_fullscreen);
                }
            }
        });

    let resolved_icon = if tray_icon_path.is_empty() {
        app.default_window_icon().cloned()
    } else {
        tauri::image::Image::from_path(tray_icon_path)
            .ok()
            .or_else(|| app.default_window_icon().cloned())
    };

    if let Some(icon) = resolved_icon {
        tray_builder = tray_builder.icon(icon);
    } else {
        eprintln!("[Pake] No tray icon available; tray will build without an icon.");
    }

    let tray = tray_builder.build(app)?;

    tray.set_icon_as_template(false)?;
    Ok(())
}

pub fn set_global_shortcut(
    app: &AppHandle,
    shortcut: String,
    _init_fullscreen: bool,
    startup_revealed: Arc<AtomicBool>,
) -> tauri::Result<()> {
    if shortcut.is_empty() {
        return Ok(());
    }

    let app_handle = app.clone();
    let shortcut_hotkey = match Shortcut::from_str(&shortcut) {
        Ok(s) => s,
        Err(error) => {
            eprintln!("[Pake] Invalid activation shortcut '{shortcut}': {error}");
            return Ok(());
        }
    };
    let last_triggered = Arc::new(Mutex::new(Instant::now()));

    if let Err(error) = app_handle.plugin(
        tauri_plugin_global_shortcut::Builder::new()
            .with_handler({
                let last_triggered = Arc::clone(&last_triggered);
                let startup_revealed = startup_revealed.clone();
                move |app, event, _shortcut| {
                    let Ok(mut last_triggered) = last_triggered.lock() else {
                        return;
                    };
                    if Instant::now().duration_since(*last_triggered) < Duration::from_millis(300) {
                        return;
                    }
                    *last_triggered = Instant::now();

                    if shortcut_hotkey.eq(event) {
                        cancel_startup_reveal(&startup_revealed);
                        toggle_all_app_windows(app, _init_fullscreen);
                    }
                }
            })
            .build(),
    ) {
        eprintln!(
            "[Pake] Failed to register global shortcut plugin '{shortcut}': {error}; continuing without it."
        );
        return Ok(());
    }

    if let Err(error) = app.global_shortcut().register(shortcut_hotkey) {
        eprintln!("[Pake] Failed to bind global shortcut '{shortcut}': {error}");
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_labels_cover_all_five_languages() {
        for language in UiLanguage::all() {
            let labels = TrayLabels::for_language(language);
            assert!(!labels.new_window.is_empty());
            assert!(!labels.show_or_hide.is_empty());
            assert!(!labels.hide.is_empty());
            assert!(!labels.show.is_empty());
            assert!(!labels.always_on_top.is_empty());
            assert!(!labels.extensions.is_empty());
            assert!(!labels.clear_cache_restart.is_empty());
            assert!(!labels.quit.is_empty());
        }
    }

    #[test]
    fn companion_window_centers_beneath_tray_and_clamps_to_work_area() {
        // Centered below a menu-bar icon at x=1200..1240 on a 2880x1800 Retina screen.
        assert_eq!(
            companion_window_position(
                (1200.0, 0.0),
                (40.0, 48.0),
                (800.0, 1000.0),
                (0.0, 50.0),
                (2880.0, 1750.0),
                12.0,
            ),
            (820, 60)
        );
        // Near the right edge of the display: clamps inside work_x + work_w - win_w.
        assert_eq!(
            companion_window_position(
                (2820.0, 0.0),
                (40.0, 48.0),
                (800.0, 1000.0),
                (0.0, 50.0),
                (2880.0, 1750.0),
                12.0,
            ),
            (2080, 60)
        );
        // Near the left edge of a secondary display at negative X.
        assert_eq!(
            companion_window_position(
                (-1900.0, 0.0),
                (40.0, 48.0),
                (800.0, 900.0),
                (-1920.0, 48.0),
                (1920.0, 1032.0),
                8.0,
            ),
            (-1920, 56)
        );
    }
}
