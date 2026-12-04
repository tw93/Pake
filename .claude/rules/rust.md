---
paths:
  - "src-tauri/**"
---

# Pake Rust + Tauri Rules

> Pake-specific Rust + Tauri rules. Standard Rust hygiene is assumed: `?` over `unwrap()`, `cargo clippy` clean, `cargo fmt` before commit. The `dist/cli.js` rebuild rule and CN mirror policy live in AGENTS.md (Working Principles / Network Mirror Behavior); the platform-sensitivity rules live in `.claude/rules/tauri-runtime.md` (Linux/Wayland WebKit compositing, AppImage warning noise), `.claude/rules/tauri-windows-inject.md` (`--incognito`) and `.claude/rules/tauri-popups-auth.md` (embedded-WebView OAuth). None are repeated here. The CLI (`bin/`) error-handling and config-type rules live in `.claude/rules/cli.md`.

## Pake-Specific

### Error handling

- No `panic!` / `.unwrap()` / `.expect()` on user-reachable paths: CLI options, config loading, event handlers, IPC commands. Use `?` and surface clear messages.
- Silent `catch {}` in TS or `let _ = ...` in Rust must surface the real error through `logger.warn` at minimum. Note `logger.warn` also feeds the `--json` warnings array; status lines belong in `logger.info`.

### Tauri trust boundary

- Packaged remote pages are untrusted. Validate semantic bounds for every `#[tauri::command]` input, keep remote capabilities limited to the exact operations required, and keep long-running IPC asynchronous so page code cannot block the app loop.
