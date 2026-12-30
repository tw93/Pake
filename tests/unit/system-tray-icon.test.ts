import os from 'os';
import path from 'path';
import fsExtra from 'fs-extra';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_PAKE_OPTIONS } from '../../bin/defaults';
import { mergeIcons, resolveSystemTrayIconPath } from '../../bin/helpers/merge';
import type {
  PakeAppOptions,
  PakeTauriConfig,
  SupportedPlatform,
} from '../../bin/types';
import { npmDirectory, setBuildDirectory } from '../../bin/utils/dir';
import logger from '../../bin/options/logger';

const tempDirs: string[] = [];

async function makeTempDir() {
  const tempDir = await fsExtra.mkdtemp(
    path.join(os.tmpdir(), 'pake-system-tray-icon-'),
  );
  tempDirs.push(tempDir);
  return tempDir;
}

describe('resolveSystemTrayIconPath', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(tempDirs.splice(0).map((dir) => fsExtra.remove(dir)));
  });

  it('keeps the default tray icon when no custom icon is configured', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});

    await expect(
      resolveSystemTrayIconPath('', 'png/icon_512.png', 'TestApp'),
    ).resolves.toBe('png/icon_512.png');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('keeps the default tray icon for unsupported file extensions', async () => {
    const tempDir = await makeTempDir();
    const sourceIcon = path.join(tempDir, 'tray.svg');
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    await fsExtra.outputFile(sourceIcon, '<svg />');

    await expect(
      resolveSystemTrayIconPath(
        sourceIcon,
        'png/icon_512.png',
        'TestApp',
        tempDir,
      ),
    ).resolves.toBe('png/icon_512.png');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('must be .ico or .png'),
    );
    await expect(
      fsExtra.pathExists(path.join(tempDir, 'TestApp.svg')),
    ).resolves.toBe(false);
  });

  it('keeps the default tray icon when the custom icon is missing', async () => {
    const tempDir = await makeTempDir();
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});

    await expect(
      resolveSystemTrayIconPath(
        path.join(tempDir, 'missing.png'),
        'png/icon_512.png',
        'TestApp',
        tempDir,
      ),
    ).resolves.toBe('png/icon_512.png');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('was not found'),
    );
  });

  it('keeps the default tray icon when copying the custom icon fails', async () => {
    const tempDir = await makeTempDir();
    const sourceIcon = path.join(tempDir, 'tray.png');
    const blockedOutputPath = path.join(tempDir, 'not-a-directory');
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});

    await fsExtra.outputFile(sourceIcon, 'custom-icon');
    await fsExtra.outputFile(blockedOutputPath, 'blocks-copy-target');

    await expect(
      resolveSystemTrayIconPath(
        sourceIcon,
        'png/icon_512.png',
        'TestApp',
        blockedOutputPath,
      ),
    ).resolves.toBe('png/icon_512.png');
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Failed to apply system tray icon'),
    );
  });

  it('returns the custom tray icon path only after copying succeeds', async () => {
    const tempDir = await makeTempDir();
    const outputDir = path.join(tempDir, 'png');
    const sourceIcon = path.join(tempDir, 'tray.png');

    await fsExtra.outputFile(sourceIcon, 'custom-icon');

    await expect(
      resolveSystemTrayIconPath(
        sourceIcon,
        'png/icon_512.png',
        'TestApp',
        outputDir,
      ),
    ).resolves.toBe('png/TestApp.png');
    await expect(
      fsExtra.readFile(path.join(outputDir, 'TestApp.png'), 'utf8'),
    ).resolves.toBe('custom-icon');
  });
});

describe('CLI tray resources', () => {
  const originalDirectory = npmDirectory;

  afterEach(async () => {
    setBuildDirectory(originalDirectory);
    vi.restoreAllMocks();
    await Promise.all(tempDirs.splice(0).map((dir) => fsExtra.remove(dir)));
  });

  async function fixture(
    showSystemTray: boolean,
    fileName = '',
    platform: SupportedPlatform = 'darwin',
  ) {
    const dir = await makeTempDir();
    setBuildDirectory(dir);
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const source = fileName ? path.join(dir, fileName) : '';
    const options: PakeAppOptions = {
      ...DEFAULT_PAKE_OPTIONS,
      identifier: 'com.pake.tray-test',
      showSystemTray,
      systemTrayIcon: source,
    };
    const config: PakeTauriConfig = {
      pake: await fsExtra.readJSON(
        path.join(import.meta.dirname, '../../src-tauri/pake.json'),
      ),
      bundle: { resources: ['existing.txt'] },
      app: {},
    };
    return {
      source,
      config,
      tauriDir: path.join(dir, 'src-tauri'),
      merge: () => mergeIcons(options, 'Probe', config, platform, 'probe'),
    };
  }

  it('registers the staged custom tray icon as a macOS bundle resource', async () => {
    const { source, config, tauriDir, merge } = await fixture(true, 'Tray.ICO');
    await fsExtra.writeFile(source, 'staged bytes');
    await merge();

    const resource = 'png/pake-tray-icon/tray.ico';
    expect(config.bundle.resources).toEqual(['existing.txt', resource]);
    expect(config.pake.system_tray_resource).toBe(resource);
    expect(config.pake.system_tray_path).toBe('');
    expect(await fsExtra.readFile(path.join(tauriDir, resource), 'utf8')).toBe(
      'staged bytes',
    );
    expect(
      await fsExtra.readJSON(path.join(tauriDir, '.pake/tray-icon.json')),
    ).toEqual({ source, resource });
  });

  it('registers the staged custom tray icon as a Windows bundle resource', async () => {
    const { source, config, tauriDir, merge } = await fixture(
      true,
      'Tray.PNG',
      'win32',
    );
    await fsExtra.writeFile(source, 'staged bytes');
    await merge();

    const resource = 'png/probe.png';
    expect(config.bundle.resources).toEqual(['existing.txt', resource]);
    expect(config.pake.system_tray_path).toBe(resource);
    expect(await fsExtra.readFile(path.join(tauriDir, resource), 'utf8')).toBe(
      'staged bytes',
    );
  });

  it.each([
    ['the tray is disabled', false, 'tray.png'],
    ['no custom icon is given', true, ''],
    ['the custom icon is not usable', true, 'tray.jpg'],
  ])(
    'adds no Windows tray resource when %s',
    async (_reason, showSystemTray, fileName) => {
      const { source, config, merge } = await fixture(
        showSystemTray,
        fileName,
        'win32',
      );
      if (source) await fsExtra.writeFile(source, 'staged bytes');
      await merge();

      expect(config.bundle.resources).toEqual(['existing.txt']);
    },
  );

  it('stages a custom icon for validation without bundling it when disabled', async () => {
    const { source, config, tauriDir, merge } = await fixture(
      false,
      'tray.png',
    );
    await fsExtra.writeFile(source, 'staged bytes');
    await merge();

    const resource = 'png/pake-tray-icon/tray.png';
    expect(config.bundle.resources).toEqual(['existing.txt']);
    expect(config.pake.system_tray_resource).toBeUndefined();
    expect(
      await fsExtra.readJSON(path.join(tauriDir, '.pake/tray-icon.json')),
    ).toEqual({ source, resource });
    expect(await fsExtra.pathExists(path.join(tauriDir, resource))).toBe(true);
  });

  it('uses the packaged app default when no custom tray icon is supplied', async () => {
    const { config, tauriDir, merge } = await fixture(true);
    await merge();

    expect(config.bundle.resources).toEqual(['existing.txt']);
    expect(config.pake.system_tray_path).toBe('');
    expect(config.pake.system_tray_resource).toBeUndefined();
    expect(
      await fsExtra.readJSON(path.join(tauriDir, '.pake/tray-icon.json')),
    ).toBeNull();
  });

  it.each([
    ['missing.png', 'Could not read'],
    ['tray.jpg', 'PNG or ICO'],
  ])(
    'rejects an invalid explicit macOS tray icon %s',
    async (fileName, reason) => {
      const { source, merge } = await fixture(false, fileName);
      const result = merge();
      await expect(result).rejects.toThrow(reason);
      await expect(result).rejects.toThrow(source);
    },
  );
});
