import os from 'os';
import path from 'path';
import fsExtra from 'fs-extra';

import type { PakeTauriConfig } from '@/types';
import { npmDirectory, tauriConfigDirectory } from '@/utils/dir';
import { generateLinuxPackageName } from '@/utils/name';
import { shellExec } from '@/utils/shell';

/** Set by the Nix package: the store path of the pake-run launcher. */
export const NIX_RUNTIME_ENV = 'PAKE_NIX_RUNTIME';

function getDataHome(): string {
  const dataHome = process.env.XDG_DATA_HOME;
  // The XDG spec says relative values must be ignored.
  return dataHome && path.isAbsolute(dataHome)
    ? dataHome
    : path.join(os.homedir(), '.local', 'share');
}

/** Quote one Exec argument, then escape it as a desktop entry string. */
export function quoteDesktopExec(argument: string): string {
  const quoted = argument.replace(/(["`$\\])/g, '\\$1').replace(/%/g, '%%');
  return `"${quoted.replace(/\\/g, '\\\\')}"`;
}

export function localizeDesktopEntry(
  content: string,
  command: string[],
  iconPath: string,
): string {
  return (
    content
      .split('\n')
      // Unlike a package, a personal web app should not offer itself as a
      // handler for every HTML file.
      .filter((line) => line && !line.startsWith('MimeType='))
      .map((line) => {
        if (line.startsWith('Exec=')) {
          return `Exec=${command.map(quoteDesktopExec).join(' ')}`;
        }
        if (line.startsWith('Icon=')) {
          return `Icon=${iconPath.replace(/\\/g, '\\\\')}`;
        }
        return line;
      })
      .join('\n') + '\n'
  );
}

/**
 * Install a built executable for the current user, without a package manager:
 * the app goes to <data home>/pake/<name>, plus one desktop entry. Returns the
 * installed executable.
 */
export async function installLinuxApp(
  binaryPath: string,
  binaryName: string,
  name: string,
): Promise<string> {
  const linuxName = generateLinuxPackageName(name);
  const desktopFile = `com.pake.${linuxName}.desktop`;
  const dataHome = getDataHome();
  const appDir = path.join(dataHome, 'pake', linuxName);
  const stagingDir = `${appDir}.new`;
  const tauriDir = path.join(npmDirectory, 'src-tauri');
  const config: PakeTauriConfig = await fsExtra.readJSON(
    path.join(tauriConfigDirectory, 'tauri.conf.json'),
  );

  await fsExtra.remove(stagingDir);
  try {
    // bin/ and lib/<product name>/ is where Tauri looks for its resources.
    const stagedBinary = path.join(stagingDir, 'bin', binaryName);
    await fsExtra.copy(binaryPath, stagedBinary);
    await fsExtra.chmod(stagedBinary, 0o755);
    const resourceDir = path.join(
      stagingDir,
      'lib',
      config.productName ?? linuxName,
    );
    for (const resource of config.bundle.resources ?? []) {
      await fsExtra.copy(
        path.join(tauriDir, resource),
        path.join(resourceDir, resource),
      );
    }
    await fsExtra.copy(
      path.resolve(tauriDir, config.bundle.icon![0]),
      path.join(stagingDir, 'icon.png'),
    );
    await fsExtra.move(stagingDir, appDir, { overwrite: true });
  } finally {
    await fsExtra.remove(stagingDir);
  }

  const installedBinary = path.join(appDir, 'bin', binaryName);
  const command = [installedBinary];
  const nixRuntime = process.env[NIX_RUNTIME_ENV];
  if (nixRuntime) {
    // A GC root in the app folder keeps the libraries the app is linked
    // against for as long as it is installed.
    const runtime = path.join(appDir, 'runtime');
    await shellExec({
      executable: 'nix-store',
      args: ['--realise', nixRuntime, '--add-root', runtime],
    });
    command.unshift(path.join(runtime, 'bin', 'pake-run'));
  }

  const entry = await fsExtra.readFile(
    path.join(tauriDir, 'assets', desktopFile),
    'utf8',
  );
  await fsExtra.outputFile(
    path.join(dataHome, 'applications', desktopFile),
    localizeDesktopEntry(entry, command, path.join(appDir, 'icon.png')),
  );
  return installedBinary;
}
