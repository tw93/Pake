---
paths:
  - "README*.md"
  - "docs/**"
  - "default_app_list.json"
  - "gallery/**"
---

# Documentation Guidelines

- **Main README**: keep only common, frequently-used parameters to avoid clutter.
- **CLI Documentation** (`docs/cli-usage.md` and locale variants): include **all** CLI parameters with detailed usage examples.
- **Rare or advanced parameters**: should have full documentation in `docs/cli-usage*.md` but minimal or no mention in the main README. Examples: `--title`, `--incognito`, `--system-tray-icon`, `--multi-window`, `--min-width`, `--min-height`.
- **README popular-packages showcase**: apps render in pairs of `<td>` cells, each with a 600px-wide screenshot from `https://raw.githubusercontent.com/tw93/static/main/pake/<Title>.png` or `.jpg` (the showcase currently mixes both; source spec 2624x1784, a Retina window capture). Upload the screenshot to `tw93/static` before pushing the README row, and note the app's download links stay 404 until the next `V*` release builds its assets.
- **App list curation**: judge showcase or `default_app_list.json` additions and removals with real demand from `gh release view <tag> --json assets` download counts, not intuition. Keep both README locales in the same order.
- **No WeChat** (maintainer 2026-11-25): WeChat forbids sign-in from unofficial clients and restricts accounts that do it, so no WeChat app goes in `default_app_list.json`, the gallery or site styles, and the FAQ points users to the official client. A UOS-header workaround signed in once, then the account lost QR sign-in on new devices for about two weeks; it was reverted in `be66cccb`. Do not restore WeChat or suggest packaging wx.qq.com. Gate: `scripts/check-source-bans.mjs` rejects `wx.qq.com` in the app list, gallery, READMEs and source.
