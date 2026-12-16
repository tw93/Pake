import path from 'path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// tauriConfig.ts reads pake.json at module load, keyed off npmDirectory.
// Point it at the repo root so the import chain resolves under vitest.
vi.mock('@/utils/dir', () => ({
  npmDirectory: process.cwd(),
  tauriConfigDirectory: path.join(process.cwd(), 'src-tauri', '.pake'),
}));

const writeIcon = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('sharp', () => ({
  default: () => ({ png: () => ({ toFile: writeIcon }) }),
}));
vi.mock('@/helpers/merge', () => ({ mergeConfig: vi.fn() }));

import MacBuilder from '@/builders/MacBuilder';
import { DEFAULT_PAKE_OPTIONS } from '@/defaults';
import { PakeAppOptions } from '@/types';

const makeBuilder = (targets?: string) =>
  new MacBuilder({ name: 'Demo', targets } as PakeAppOptions);

describe('MacBuilder target selection', () => {
  // The CI fast-test step runs with PAKE_CREATE_APP=1, which forces the macOS
  // build format to `app` and strips the DMG name suffix. Clear it so these
  // DMG-naming assertions stay deterministic regardless of the ambient env.
  beforeEach(() => {
    vi.stubEnv('PAKE_CREATE_APP', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds an app bundle when --targets app is requested', () => {
    // The app format ships a bare `.app`, so the file name carries no
    // version/arch suffix. This proves `--targets app` is honoured rather
    // than silently coerced to the default DMG.
    expect(makeBuilder('app').getFileName()).toBe('Demo');
  });

  it('builds a DMG when --targets dmg is requested', () => {
    expect(makeBuilder('dmg').getFileName()).toMatch(/^Demo_.+/);
  });

  it('defaults to a DMG when no target is given', () => {
    expect(makeBuilder(undefined).getFileName()).toMatch(/^Demo_.+/);
  });

  it('keeps treating arch values as DMG builds with an arch suffix', () => {
    expect(makeBuilder('apple').getFileName()).toMatch(/_aarch64$/);
    expect(makeBuilder('intel').getFileName()).toMatch(/_x64$/);
    expect(makeBuilder('universal').getFileName()).toMatch(/_universal$/);
  });
});

describe('macOS default window icon staging', () => {
  class TestMacBuilder extends MacBuilder {
    prepare() {
      return this.prepareBuild('https://example.com');
    }
  }

  beforeEach(() => {
    writeIcon.mockClear();
  });

  it.each([
    {
      label: 'tray disabled',
      options: { showSystemTray: false },
      replace: true,
    },
    {
      label: 'custom tray icon',
      options: { showSystemTray: true, systemTrayIcon: 'tray.png' },
      replace: true,
    },
    {
      label: 'default tray icon',
      options: { showSystemTray: true },
      replace: false,
    },
    {
      label: 'kept binary',
      options: {
        showSystemTray: true,
        systemTrayIcon: 'tray.png',
        keepBinary: true,
      },
      replace: false,
    },
    { label: 'unbundled binary', options: { bundle: false }, replace: false },
  ])(
    'stages the fallback PNG for $label only when eligible',
    async ({ options, replace }) => {
      const builder = new TestMacBuilder({
        ...DEFAULT_PAKE_OPTIONS,
        ...options,
        name: 'Demo',
        identifier: 'com.pake.demo',
      });
      await builder.prepare();

      if (replace) {
        expect(writeIcon).toHaveBeenCalledExactlyOnceWith(
          path.join(process.cwd(), 'src-tauri', 'icons', 'icon.png'),
        );
      } else {
        expect(writeIcon).not.toHaveBeenCalled();
      }
    },
  );
});
