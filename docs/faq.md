# Frequently Asked Questions (FAQ)

<div align="center">

**English** · [中文](faq_CN.md)

</div>

Common issues and solutions when using Pake.

## Table of Contents

- [Build Issues](#build-issues)
  - [Rust Version Error: "feature 'edition2024' is required"](#rust-version-error-feature-edition2024-is-required)
  - [Linux: Build Error "Can't detect any appindicator library"](#linux-build-error-cant-detect-any-appindicator-library)
  - [Linux: Installing on Fedora / RHEL / Oracle Linux (RPM-based distros)](#linux-installing-on-fedora--rhel--oracle-linux-rpm-based-distros)
  - [Linux: AppImage Build Fails with "failed to run linuxdeploy"](#linux-appimage-build-fails-with-failed-to-run-linuxdeploy)
  - [Linux: AppImage Crashes at Launch with WebKitNetworkProcess Not Found](#linux-appimage-crashes-at-launch-with-webkitnetworkprocess-not-found)
  - [Linux: AppImage Opens but Buttons or Keyboard Do Not Work on Wayland](#linux-appimage-opens-but-buttons-or-keyboard-do-not-work-on-wayland)
  - [Linux: "cargo: command not found" After Installing Rust](#linux-cargo-command-not-found-after-installing-rust)
  - [Windows: Installation Timeout During First Build](#windows-installation-timeout-during-first-build)
  - [Windows: Missing Visual Studio Build Tools](#windows-missing-visual-studio-build-tools)
  - [macOS: Build Fails with Module Compilation Errors](#macos-build-fails-with-module-compilation-errors)
- [Runtime Issues](#runtime-issues)
  - [App Window is Too Small/Large](#app-window-is-too-smalllarge)
  - [App Icon Not Showing Correctly](#app-icon-not-showing-correctly)
  - [Website Features Not Working (Login, Upload, etc.)](#website-features-not-working-login-upload-etc)
  - [App Uses More Memory Than Expected](#app-uses-more-memory-than-expected)
- [Installation Issues](#installation-issues)
  - [Permission Denied When Installing Globally](#permission-denied-when-installing-globally)
- [Getting Help](#getting-help)

## Build Issues

### Rust Version Error: "feature 'edition2024' is required"

When building Pake or using the CLI, you encounter an error like:

```txt
error: failed to parse manifest
Caused by:
  feature `edition2024` is required
  this Cargo does not support nightly features, but if you switch to nightly channel you can add `cargo-features = ["edition2024"]`
  to enable this feature
```

**Why This Happens:**

Pake's dependency chain from `tauri` through `image` and `moxcms` to `pxfm v0.1.25` requires Rust edition2024, which became stable in Rust 1.85.0 (released February 2025). If your Rust version is older (e.g., 1.82.0 from August 2024), you'll see this error.

Update your Rust toolchain to version 1.85.0 or later, then retry your build command:

```bash
# Update to the latest stable Rust version
rustup update stable

# Or install the latest stable version
rustup install stable

# Verify the update
rustc --version
# Should show: rustc 1.85.0 or higher
```

A development environment needs:

- Rust ≥1.85.0 (check with `rustc --version`)
- Node.js ≥22.12.0 (check with `node --version`)

See [Prerequisites](advanced-usage.md#prerequisites) for the full list.

### Linux: Build Error "Can't detect any appindicator library"

When building on Ubuntu 24.04 or newer, you may encounter:

```txt
Can't detect any appindicator library
```

Or potentially errors related to Icon RGBA in older versions.

Ubuntu 24.04+ replaced `libappindicator3-dev` with `libayatana-appindicator3-dev`, so install the correct dependency:

```bash
sudo apt-get update
sudo apt-get install -y libayatana-appindicator3-dev
```

On Fedora and other RPM-based distros with the same error, install `libappindicator-gtk3-devel`:

```bash
sudo dnf install -y libappindicator-gtk3-devel
```

### Linux: Installing on Fedora / RHEL / Oracle Linux (RPM-based distros)

On RPM-based distros (Fedora, RHEL, Oracle Linux, Rocky, AlmaLinux, openSUSE) a `.deb` package cannot be installed by the system package manager, and older Pake versions always built a `.deb` first.

Pake picks the default bundle target from `/etc/os-release`: RPM-based distros default to `rpm, appimage`, while Debian/Ubuntu keep `deb, appimage`, so the basic command already produces an installable package:

```bash
pake https://github.com --name GitHub
sudo dnf install ./GitHub.rpm   # or: sudo rpm -i ./GitHub.rpm
```

You can also choose the format explicitly at any time:

```bash
pake https://github.com --name GitHub --targets rpm        # RPM package
pake https://github.com --name GitHub --targets appimage   # portable AppImage
```

When several targets build (the default), one format failing no longer aborts the others: if the `.rpm`/`.deb` bundler fails, the AppImage is still produced as a portable fallback. AppImage runs without installation:

```bash
chmod +x ./GitHub.AppImage
./GitHub.AppImage
```

> Building an `.rpm` requires `rpm-build` (`sudo dnf install rpm-build`). If you only need a runnable app without packaging, add `--keep-binary` to also copy the raw executable next to the installer.

### Linux: AppImage Build Fails with "failed to run linuxdeploy"

When building AppImage on Linux (Debian, Ubuntu, Arch, etc.), you may encounter errors like:

```txt
Error: failed to run linuxdeploy
Error: strip: Unable to recognise the format of the input file
ERROR: Failed to run plugin: gtk
cp: cannot stat '/usr/lib/gdk-pixbuf-2.0/2.10.0': No such file or directory
```

**Identify which failure you have first.** Two distinct problems share the `failed to run linuxdeploy` message:

- `strip: Unable to recognise the format of the input file`: a strip incompatibility. Use Solution 1.
- `Failed to run plugin: gtk` together with `cannot stat '/usr/lib/gdk-pixbuf-2.0/...'`: linuxdeploy's gtk plugin cannot find the gdk-pixbuf loaders. `NO_STRIP` will not help. Install the loaders, refresh the cache, then rebuild:

```bash
# Arch
sudo pacman -S gdk-pixbuf2 librsvg
# Debian / Ubuntu
sudo apt install librsvg2-common gdk-pixbuf2.0-bin
# refresh the loader cache, then rebuild
gdk-pixbuf-query-loaders --update-cache
```

**Solution 1: Automatic NO_STRIP Retry (Recommended)**

Pake CLI now automatically retries AppImage builds with `NO_STRIP=1` when linuxdeploy fails to strip the binary. To skip the strip step from the very first attempt (or when scripting your own builds), set the variable manually:

```bash
NO_STRIP=1 pake https://example.com --name MyApp --targets appimage
```

This bypasses the library stripping process that often causes issues on certain Linux distributions.

**Solution 2: Install System Dependencies**

If NO_STRIP doesn't work, install all required system dependencies, then try building again:

```bash
sudo apt update
sudo apt install -y \
  libdbus-1-dev \
  libsoup-3.0-dev \
  libjavascriptcoregtk-4.1-dev \
  libwebkit2gtk-4.1-dev \
  build-essential \
  curl wget file \
  libxdo-dev \
  libssl-dev \
  libgtk-3-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  gnome-video-effects \
  libglib2.0-dev \
  libgirepository1.0-dev \
  pkg-config
```

**Solution 3: Use DEB Format Instead**

DEB packages are more stable on Debian-based systems:

```bash
pake https://example.com --name MyApp --targets deb
```

**Solution 4: Use Docker (with FUSE access)**

Build in a clean environment without installing dependencies. AppImage tooling needs access to `/dev/fuse`, so run the container in privileged mode (or grant FUSE explicitly):

```bash
docker run --rm --privileged \
  --device /dev/fuse \
  --security-opt apparmor=unconfined \
  -v $(pwd)/output:/output \
  ghcr.io/tw93/pake:latest \
  https://example.com --name MyApp --targets appimage
```

> **Tip:** The generated AppImage may be owned by root. Run `sudo chown $(id -nu):$(id -ng) ./output/myapp.AppImage` afterwards.

**Why This Happens:**

This is a known issue with Tauri's linuxdeploy tool, which can fail when:

- System libraries have incompatible formats for stripping
- Building on newer distributions (Arch, Debian Trixie, etc.)
- Missing WebKit2GTK or GTK development libraries

### Linux: AppImage Crashes at Launch with WebKitNetworkProcess Not Found

The AppImage builds successfully but crashes immediately at launch:

```txt
** ERROR **: Unable to spawn a new child process: Failed to spawn child process
"././/lib/webkit2gtk-4.1/WebKitNetworkProcess" (No such file or directory)
```

This only affects AppImages built locally on a non-Debian distribution (Arch, Fedora, etc.). Pake's official AppImage releases are built in a Debian-based environment and are not affected.

**Why This Happens:**
This is an upstream Tauri bundler limitation ([tauri-apps/tauri#5292](https://github.com/tauri-apps/tauri/issues/5292)). When bundling, Tauri rewrites the absolute WebKit helper path baked into `libwebkit2gtk*.so` to a relative `././...` form, and copies the helper binaries based on the Debian library layout (`/usr/lib/<arch-triple>/webkit2gtk-4.1`). On Arch the helpers live in `/usr/lib/webkit2gtk-4.1` with no architecture triple, so the patched relative path points at a `lib/webkit2gtk-4.1` directory that does not exist inside the bundle, and `WebKitNetworkProcess` can never be found. Pake does not control this step: the AppDir layout and path patching are produced entirely by `tauri build`.

**Solution 1: Use the Arch native package (recommended on Arch)**

```bash
pake https://example.com --name MyApp --targets zst
```

This produces a pacman package (`*.pkg.tar.zst`) that installs to system paths, so WebKit resolves its helper processes natively and there is no relocation problem. Install it with `sudo pacman -U myapp-*.pkg.tar.zst`.

**Solution 2: Build the AppImage in Docker (Debian-based)**

Building inside Pake's Docker image matches the library layout the AppImage bundler expects:

```bash
docker run --rm --privileged \
  --device /dev/fuse \
  --security-opt apparmor=unconfined \
  -v $(pwd)/output:/output \
  ghcr.io/tw93/pake:latest \
  https://example.com --name MyApp --targets appimage
```

**Workaround for an already-built AppImage:**
Extract it, add the missing symlink, then launch the inner `AppRun`:

```bash
./myapp.AppImage --appimage-extract
cd squashfs-root
mkdir -p lib && ln -s ../usr/lib/webkit2gtk-4.1 lib/webkit2gtk-4.1
./AppRun
```

### Linux: AppImage Opens but Buttons or Keyboard Do Not Work on Wayland

On some pure Wayland compositors, especially niri, the AppImage can open but page buttons cannot be clicked or keyboard input does not reach the webview.

Pake automatically avoids the conservative WebKit rendering flags in niri sessions. To force the same native WebKit path manually, launch the app with:

```bash
PAKE_LINUX_WEBKIT_SAFE_MODE=0 ./myapp.AppImage
```

If your system shows a blank window instead, re-enable the conservative WebKit workaround:

```bash
PAKE_LINUX_WEBKIT_SAFE_MODE=1 ./myapp.AppImage
```

**Why This Happens:**
With WebKitGTK 2.52 or later, on both X11 and Wayland, Pake uses shared-memory rendering (`WEBKIT_DMABUF_RENDERER_FORCE_SHM=1`) instead of disabling the renderer, preserving the hardware acceleration needed for video. Older WebKitGTK versions keep the existing compatibility flags; niri keeps native rendering. Explicit WebKit variables are respected. `PAKE_LINUX_WEBKIT_SAFE_MODE=1` selects the old conservative mode, while `0` removes the two disabling flags and skips automatic workarounds.

### Linux: "cargo: command not found" After Installing Rust

You installed Rust but Pake still reports "cargo: command not found".

Pake CLI automatically reloads the Rust environment. If the issue persists, reload it or restart your terminal, then try building again:

```bash
# Reload environment in current terminal
source ~/.cargo/env

# Or restart your terminal
```

### Windows: Installation Timeout During First Build

When building for the first time on Windows, you may encounter:

```txt
Error: Command timed out after 900000ms: "cd ... && pnpm install"
```

**Why This Happens:**

First-time installation on Windows can be slow due to:

- Native module compilation (requires Visual Studio Build Tools)
- Large dependency downloads (Tauri, Rust toolchain)
- Windows Defender real-time scanning
- Network connectivity issues

**Solution 1: Enable CN Mirror Explicitly**

Pake CLI uses the official npm and Rust sources by default. If downloads are slow in China, opt in to CN mirrors:

```bash
# macOS/Linux
PAKE_USE_CN_MIRROR=1 pake https://github.com --name GitHub
```

```powershell
# Windows PowerShell
$env:PAKE_USE_CN_MIRROR="1"; pake https://github.com --name GitHub
```

**Solution 2: Manual Installation**

If dependency installation still fails, manually install dependencies:

```bash
# Navigate to pake-cli installation directory
cd %LOCALAPPDATA%\pnpm\global\5\.pnpm\pake-cli@VERSION\node_modules\pake-cli

# Install with CN mirror
pnpm install --registry=https://registry.npmmirror.com

# Then retry your build
pake https://github.com --name GitHub
```

**Solution 3: Improve Network Speed**

- Use a stable network connection
- Temporarily disable antivirus software during installation
- Use a VPN or proxy if needed

**Expected Time:**

- First installation: 10-15 minutes on Windows
- Subsequent builds: Much faster (dependencies cached)

### Windows: Missing Visual Studio Build Tools

Build fails with errors about missing MSVC or Windows SDK.

Install Visual Studio Build Tools:

1. Download [Visual Studio Build Tools](https://visualstudio.microsoft.com/downloads/#build-tools-for-visual-studio-2022)
2. During installation, select "Desktop development with C++"
3. For ARM64 support: Also select "MSVC v143 - VS 2022 C++ ARM64 build tools" under Individual Components

### macOS: Build Fails with Module Compilation Errors

On macOS 26 Beta or newer, you may see errors related to `CoreFoundation` or `_Builtin_float` modules.

Create a configuration file to use compatible SDK:

```bash
cat > src-tauri/.cargo/config.toml << 'EOF'
[env]
MACOSX_DEPLOYMENT_TARGET = "15.0"
SDKROOT = "/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk"
EOF
```

This file is already in `.gitignore` and won't be committed.

## Runtime Issues

### App Window is Too Small/Large

Specify custom dimensions when building:

```bash
pake https://example.com --width 1200 --height 800
```

See [CLI Usage Guide](cli-usage.md#width) for all window options.

### App Icon Not Showing Correctly

Custom icon doesn't appear or shows default icon.

Ensure you're using the correct icon format for your platform:

- **macOS**: `.icns`, or a local Icon Composer `.icon` package. If you pass a `.icon`, include a sibling `.icns` of the same basename for macOS versions before 26. Compiling the appearance variants needs Xcode 26+ (`actool`). If `actool` is missing, too old, or fails (see tauri-apps/tauri#15315 and #16386 on Xcode 27), the `.icns` fallback is used.
- **Windows**: `.ico` format
- **Linux**: `.png` format

```bash
# macOS
pake https://example.com --icon ./icon.icns
pake https://example.com --icon ./AppIcon.icon

# Windows
pake https://example.com --icon ./icon.ico

# Linux
pake https://example.com --icon ./icon.png
```

Pake can automatically convert ordinary image files, but providing the correct format is more reliable. An Icon Composer `.icon` cannot be converted from a PNG and cannot be downloaded from a URL.

### Website Features Not Working (Login, Upload, etc.)

Some website features don't work in the Pake app.

This is usually due to web compatibility issues. Try:

1. **Set custom User Agent:**

   ```bash
   pake https://example.com --user-agent "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
   ```

2. **Inject custom JavaScript:**

   ```bash
   pake https://example.com --inject ./fix.js
   ```

   For pages that need periodic reloads, you can keep this behavior in a small injected script instead of adding a dedicated Pake option:

   ```javascript
   function isEditing(element) {
     if (!element) return false;
     const tagName = element.tagName;
     return (
       element.isContentEditable ||
       tagName === "INPUT" ||
       tagName === "TEXTAREA" ||
       tagName === "SELECT"
     );
   }

   setInterval(() => {
     if (!document.hidden && !isEditing(document.activeElement)) {
       window.location.reload();
     }
   }, 300000);
   ```

   Save it as `refresh.js` and package with:

   ```bash
   pake https://news.ycombinator.com --name HackerNews --inject ./refresh.js
   ```

3. **Check if the site requires specific permissions** that may not be available in WebView

4. **Be aware of embedded-webview sign-in limits**

   Some authentication providers, especially Google, may block sign-in inside embedded webviews. Because Pake packages sites into a desktop webview, Google properties or sites that rely on Google OAuth may still fail to sign in even when `--new-window` or `--multi-window` is enabled. This is provider policy, not a packaging bug, so use the normal browser, a browser-installed app, or a native desktop client for those sites.

   When a site signs in through a popup with a size of its own (the Google button on TikTok, Notion and X, or Sign in with Apple on Yelp and Upwork), Pake on macOS and Windows opens that popup as a separate window, so it can hand the result back to the page that opened it and close itself, with or without `--new-window`. A sign-in the site opens as a link, or as a `window.open` with no size, continues in the current window on macOS and Linux, and so does every sign-in popup on Linux for now.

   If a site signs in through an email magic link that opens in your default browser instead of Pake, copy the link from the email, switch back to the Pake app, and press `Cmd+Shift+L` (**Open URL…** in the **Navigation** menu on macOS) or `Ctrl+Shift+L` (Windows and Linux) to open it directly inside the app's own cookie session. If your company SSO lives on a separate custom domain that bounces out to the browser, allow it with `--safe-domain <domain>` or `--internal-url-regex`.

   On macOS a Pake app keeps its own passkeys in the Mac's Secure Enclave and signs in with Touch ID, or with the login password on a Mac without it. They stay in that app on that Mac, so a passkey saved in iCloud Keychain or on an iPhone is not offered: sign in another way once, then add a passkey in the site's settings. This needs Apple silicon or an Intel Mac with a T2 chip. An app made with `--incognito` or `--ignore-certificate-errors` keeps none, and signing in by scanning a QR code with a phone is not supported yet.

5. **WeChat**

   WeChat does not allow sign-in from unofficial clients and may restrict the account, for example blocking QR sign-in on new devices for about two weeks. Pake no longer ships a WeChat app; use the official WeChat desktop client rather than packaging wx.qq.com.

6. **Cloudflare or bot-verification loops forever**

   Some sites (e.g. ChatGPT) put a Cloudflare challenge in front of the page. The system WebView, especially WebKitGTK on Linux, is often flagged by these challenges and loops without passing, even with a custom `--user-agent`. This is the challenge provider detecting a non-standard browser engine, not a Pake bug, and there is no reliable Pake-side workaround. As with item 4, use the site in a regular browser or a native client when it gates behind such a check.

### App Uses More Memory Than Expected

The app spawns a WebKitWebProcess (Linux) or WebContent process (macOS) that uses several hundred MB of RAM, which seems to contradict the README's "typically under 10 MB" figure.

**Explanation:**

That number is the installer size on disk, not runtime memory. At runtime Pake renders through your system WebView (WebKitWebProcess on Linux, WKWebView on macOS), and that process's memory is governed by the engine and the page you load, not by Pake. A heavy SPA like Gemini, Slack, or ChatGPT uses a comparable amount opening in any WebKitGTK browser such as GNOME Web. Pake adds very little on top of the WebView, so there is no Pake-side setting that meaningfully lowers it. This is inherent to using the system WebView and is the trade-off for the small binary size.

## Installation Issues

### Permission Denied When Installing Globally

`npm install -g pake-cli` fails with permission errors.

Use one of these approaches:

```bash
# Option 1: Use npx (no installation needed)
npx pake-cli https://example.com

# Option 2: Fix npm permissions
npm config set prefix ~/.npm-global
echo 'export PATH=~/.npm-global/bin:$PATH' >> ~/.bashrc
source ~/.bashrc
npm install -g pake-cli

# Option 3: Use pnpm (recommended)
pnpm install -g pake-cli
```

## Getting Help

If your issue isn't covered here:

1. Check the [CLI Usage Guide](cli-usage.md) for detailed parameter documentation
2. See [Advanced Usage](advanced-usage.md) for prerequisites and system setup
3. Search [existing GitHub issues](https://github.com/tw93/Pake/issues)
4. [Open a new issue](https://github.com/tw93/Pake/issues/new) with:
   - Your OS and version
   - Node.js and Rust versions (`node --version`, `rustc --version`)
   - Complete error message
   - Build command you used
