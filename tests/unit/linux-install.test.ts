import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dirs = vi.hoisted(() => ({ root: '' }));
vi.mock('@/utils/dir', () => ({
  get npmDirectory() {
    return dirs.root;
  },
  get tauriConfigDirectory() {
    return `${dirs.root}/src-tauri/.pake`;
  },
}));
vi.mock('@/utils/shell', () => ({ shellExec: vi.fn(async () => 0) }));

import {
  installLinuxApp,
  localizeDesktopEntry,
  NIX_RUNTIME_ENV,
  quoteDesktopExec,
} from '@/helpers/linux-install';
import { buildLinuxDesktopContent } from '@/helpers/merge';
import { shellExec } from '@/utils/shell';

let dataHome = '';
let binary = '';

beforeEach(async () => {
  dirs.root = await fs.mkdtemp(path.join(os.tmpdir(), 'pake-install-test-'));
  dataHome = path.join(dirs.root, 'data');
  binary = path.join(dirs.root, 'demo-app-binary');
  vi.stubEnv('XDG_DATA_HOME', dataHome);
  vi.stubEnv(NIX_RUNTIME_ENV, '');
  vi.mocked(shellExec).mockClear();
  const tauri = path.join(dirs.root, 'src-tauri');
  await fs.outputFile(binary, 'v1');
  await fs.outputFile(path.join(tauri, 'png', 'demo-app_512.png'), 'icon');
  await fs.outputFile(
    path.join(tauri, 'assets', 'com.pake.demo-app.desktop'),
    buildLinuxDesktopContent('Demo App', undefined, 'pake-demo-app'),
  );
  await fs.outputJSON(path.join(tauri, '.pake', 'tauri.conf.json'), {
    productName: 'demo-app',
    bundle: {
      icon: ['png/demo-app_512.png'],
      resources: ['png/demo-app_512.png'],
    },
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.remove(dirs.root);
});

const install = () => installLinuxApp(binary, 'pake-demo-app', 'demo-app');
const readEntry = () =>
  fs.readFile(
    path.join(dataHome, 'applications', 'com.pake.demo-app.desktop'),
    'utf8',
  );

describe('Linux --install', () => {
  it('installs the executable, resources, icon and desktop entry', async () => {
    const installed = await install();
    const appDir = path.join(dataHome, 'pake', 'demo-app');
    expect(installed).toBe(path.join(appDir, 'bin', 'pake-demo-app'));
    expect(await fs.readFile(installed, 'utf8')).toBe('v1');
    expect(
      await fs.pathExists(
        path.join(appDir, 'lib', 'demo-app', 'png', 'demo-app_512.png'),
      ),
    ).toBe(true);
    const lines = (await readEntry()).split('\n');
    expect(lines).toContain('Name=Demo App');
    expect(lines).toContain(`Exec=${quoteDesktopExec(installed)}`);
    expect(lines.some((line) => line.startsWith('MimeType='))).toBe(false);
    expect(shellExec).not.toHaveBeenCalled();
  });

  it('replaces an existing installation and leaves no staging folder', async () => {
    await install();
    const stale = path.join(dataHome, 'pake', 'demo-app', 'lib', 'stale');
    await fs.outputFile(stale, 'old');
    await fs.writeFile(binary, 'v2');
    expect(await fs.readFile(await install(), 'utf8')).toBe('v2');
    expect(await fs.pathExists(stale)).toBe(false);
    expect(await fs.readdir(path.join(dataHome, 'pake'))).toEqual(['demo-app']);
  });

  it('starts the app through the Nix launcher and pins it', async () => {
    vi.stubEnv(NIX_RUNTIME_ENV, '/nix/store/x-pake-run');
    const installed = await install();
    const runtime = path.join(dataHome, 'pake', 'demo-app', 'runtime');
    expect(shellExec).toHaveBeenCalledWith({
      executable: 'nix-store',
      args: ['--realise', '/nix/store/x-pake-run', '--add-root', runtime],
    });
    const launcher = path.join(runtime, 'bin', 'pake-run');
    expect((await readEntry()).split('\n')).toContain(
      `Exec=${quoteDesktopExec(launcher)} ${quoteDesktopExec(installed)}`,
    );
  });

  it('escapes reserved characters in desktop entries', () => {
    expect(quoteDesktopExec('/a b/100%')).toBe('"/a b/100%%"');
    expect(quoteDesktopExec('/a$b')).toBe('"/a\\\\$b"');
    expect(localizeDesktopEntry('Exec=x\n\nIcon=x\n', ['/y'], '/i.png')).toBe(
      'Exec="/y"\nIcon=/i.png\n',
    );
  });
});
