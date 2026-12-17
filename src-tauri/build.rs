fn main() {
    println!("cargo:rerun-if-changed=.pake/pake.json");
    println!("cargo:rerun-if-changed=.pake/tauri.conf.json");
    if cfg!(feature = "cli-build")
        && std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos")
        && std::env::var("PROFILE").as_deref() == Ok("release")
    {
        // Keep Rust-mangled names out of the CLI executable's export trie.
        // The linker still exports native symbols used by the macOS runtime.
        let list = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("hide-rust-exports.txt");
        println!("cargo:rerun-if-changed={}", list.display());
        println!("cargo:rustc-link-arg-bin=pake=-Wl,-unexported_symbols_list");
        println!("cargo:rustc-link-arg-bin=pake=-Xlinker");
        println!("cargo:rustc-link-arg-bin=pake={}", list.display());
    }

    #[cfg(all(target_os = "macos", feature = "cli-build"))]
    validate_macos_tray_icon();

    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "download_file",
            "send_notification",
            "close_notification",
            "increment_dock_badge",
            "set_dock_badge",
            "set_dock_badge_label",
            "clear_dock_badge",
            "update_theme_mode",
            "set_zoom",
            "webview_navigate",
            "set_title_bar_color",
            "titlebar_double_click",
            "quit_app",
            "reveal_download",
        ]),
    ))
    .expect("Failed to build Pake permissions")
}

#[cfg(all(target_os = "macos", feature = "cli-build"))]
fn validate_macos_tray_icon() {
    use std::{fs, io, path::Path};

    const MANIFEST: &str = ".pake/tray-icon.json";
    let contents = match fs::read_to_string(MANIFEST) {
        Ok(contents) => contents,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            // Older generated workspaces only contain the app configuration.
            println!("cargo:rerun-if-changed=.pake");
            return;
        }
        Err(error) => panic!("Could not read tray icon build manifest: {error}"),
    };
    println!("cargo:rerun-if-changed={MANIFEST}");
    let manifest: serde_json::Value =
        serde_json::from_str(&contents).expect("Invalid tray icon build manifest");
    if manifest.is_null() {
        return;
    }
    let source = manifest["source"]
        .as_str()
        .expect("Missing source path in tray icon build manifest");
    let resource = Path::new(
        manifest["resource"]
            .as_str()
            .expect("Missing resource path in tray icon build manifest"),
    );
    println!("cargo:rerun-if-changed={}", resource.display());

    let decode = || -> image::ImageResult<()> {
        let format = image::ImageFormat::from_path(resource)?;
        image::ImageReader::with_format(io::BufReader::new(fs::File::open(resource)?), format)
            .decode()?;
        Ok(())
    };
    if let Err(error) = decode() {
        eprintln!("Invalid system tray icon {source:?}: {error}");
        std::process::exit(1);
    }
}
