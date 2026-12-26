import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const rustRoot = path.join(process.cwd(), 'src-tauri', 'src');
const windowSource = fs.readFileSync(
  path.join(rustRoot, 'app', 'window.rs'),
  'utf8',
);
const visibilitySources = [
  path.join(rustRoot, 'lib.rs'),
  path.join(rustRoot, 'app', 'setup.rs'),
  path.join(rustRoot, 'app', 'window.rs'),
].map((source) => fs.readFileSync(source, 'utf8'));

describe('Windows taskbar icon reapplication', () => {
  it('targets the large taskbar icon instead of only the small window icon', () => {
    expect(windowSource).toContain('ExtractIconExW');
    expect(windowSource).toContain('WM_SETICON');
    expect(windowSource).toContain('ICON_BIG');
  });

  it('reapplies the icon after every explicit window show', () => {
    expect(windowSource).toMatch(
      /window\.show\(\)\?;\s+sync_webview_visibility\(window, true\);\s+reapply_window_icon\(window\);/,
    );
    const shows = visibilitySources.flatMap(
      (source) => source.match(/\bwindow\.show\(\)/g) ?? [],
    );
    expect(shows).toHaveLength(1);
  });

  it('pairs each window visibility transition with WebView2', () => {
    const lib = visibilitySources[0];
    expect(windowSource).toContain(
      'let webview: &tauri::Webview = window.as_ref();',
    );
    expect(windowSource).toContain('webview.show()');
    expect(windowSource).toContain('webview.hide()');
    expect(windowSource).toMatch(
      /window\.hide\(\)\.is_ok\(\) \{\s+sync_webview_visibility\(window, false\);/,
    );
    expect(windowSource).toMatch(
      /if !visible \{\s+sync_webview_visibility\(&window, false\);/,
    );
    expect(lib).toContain('sync_webview_visibility(&webview, false)');
    expect(lib).not.toMatch(/\bwindow\.show\(\)/);
  });
});
