import os from 'os';
import path from 'path';
import fsExtra from 'fs-extra';
import chalk from 'chalk';
import prompts from 'prompts';

import { PakeAppOptions } from '@/types';
import {
  checkRustInstalled,
  ensureRustEnv,
  hasWindowsGnuToolchain,
  hasWindowsMsvcBuildTools,
  installRust,
} from '@/helpers/rust';
import { mergeConfig } from '@/helpers/merge';
import tauriConfig from '@/helpers/tauriConfig';
import {
  generateIdentifierSafeName,
  generateLinuxPackageName,
} from '@/utils/name';
import { npmDirectory, packageDirectory } from '@/utils/dir';
import { PakeError } from '@/utils/error';
import { getSpinner } from '@/utils/info';
import { BuildArtifact, isInteractive } from '@/utils/output';
import { shellExec, type ShellCommand } from '@/utils/shell';
import { hasReadyTauriCli } from '@/utils/tauri-cli';
import { CN_MIRROR_ENV, isCnMirrorEnabled } from '@/utils/mirror';
import { IS_MAC, IS_WIN } from '@/utils/platform';
import logger from '@/options/logger';
import {
  configureCargoRegistry,
  detectPackageManager,
  getBuildEnvironment,
  getPanicStrategyEnvironment,
  getBuildTimeout,
  getInstallCommand,
  getInstallTimeout,
  getWindowsGnuBuildEnvironment,
} from './env';
// Appended to the error when a Linux AppImage build fails for good. linuxdeploy's
// diagnostics stream to the terminal (stdio: 'inherit') and never reach
// error.message, so we cannot name the exact cause. We only reach here after
// NO_STRIP=1 has been applied and still failed, so strip is shown as ruled out.
const APPIMAGE_BAR = '━'.repeat(56);
const APPIMAGE_FAILURE_GUIDANCE =
  `\n\n${APPIMAGE_BAR}\n` +
  'Linux AppImage Build Failed\n' +
  `${APPIMAGE_BAR}\n\n` +
  'The AppImage bundler (linuxdeploy) failed. Common causes and fixes:\n\n' +
  '  • Strip incompatibility (glibc 2.38+): NO_STRIP=1 was already applied and\n' +
  '    the build still failed, so strip is likely not the cause.\n' +
  '  • Missing gdk-pixbuf loaders (e.g. "cannot stat\n' +
  "    '/usr/lib/gdk-pixbuf-2.0/...'\"): install them, then rebuild:\n" +
  '      Arch:    sudo pacman -S gdk-pixbuf2 librsvg\n' +
  '      Debian:  sudo apt install librsvg2-common gdk-pixbuf2.0-bin\n' +
  '      Fedora:  sudo dnf install gdk-pixbuf2-modules librsvg2\n' +
  '      then:    sudo gdk-pixbuf-query-loaders --update-cache\n' +
  '      (Arch refreshes the cache automatically via a pacman hook)\n' +
  '  • Running in Docker/container: AppImage needs /dev/fuse:\n' +
  '      --privileged --device /dev/fuse --security-opt apparmor=unconfined\n\n' +
  'Still stuck? Build a DEB instead: pake <url> --targets deb\n' +
  'Detailed guide: https://github.com/tw93/Pake/blob/main/docs/faq.md\n' +
  APPIMAGE_BAR;

export default abstract class BaseBuilder {
  protected options: PakeAppOptions;
  private artifacts: BuildArtifact[] = [];

  protected constructor(options: PakeAppOptions) {
    this.options = options;
  }

  /** Final artifacts produced by this build, for the `--json` result. */
  getArtifacts(): BuildArtifact[] {
    return [...this.artifacts];
  }

  /** Architecture reported in the `--json` result. */
  getReportArch(): string {
    return this.options.multiArch ? 'universal' : process.arch;
  }

  // Drop a recorded artifact whose file was later removed (e.g. the
  // temporary .deb consumed by zst repacking), so --json never lists a
  // path that no longer exists.
  protected removeArtifact(artifactPath: string): void {
    const resolved = path.resolve(artifactPath);
    this.artifacts = this.artifacts.filter(
      (artifact) => artifact.path !== resolved,
    );
  }

  protected async recordArtifact(
    artifactPath: string,
    format: string,
  ): Promise<void> {
    try {
      const stat = await fsExtra.stat(artifactPath);
      let sizeBytes = stat.size;
      if (stat.isDirectory()) {
        sizeBytes = await this.getPathSize(artifactPath);
      }
      this.artifacts.push({
        path: path.resolve(artifactPath),
        sizeBytes,
        format,
      });
    } catch {
      // Never fail a finished build over size bookkeeping.
      this.artifacts.push({
        path: path.resolve(artifactPath),
        sizeBytes: 0,
        format,
      });
    }
  }

  protected async getPathSize(directory: string): Promise<number> {
    let size = 0;
    for (const entry of await fsExtra.readdir(directory, {
      withFileTypes: true,
    })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        size += await this.getPathSize(entryPath);
      } else if (entry.isFile()) {
        size += (await fsExtra.stat(entryPath)).size;
      }
    }
    return size;
  }

  async prepare() {
    const tauriSrcPath = path.join(npmDirectory, 'src-tauri');
    const tauriTargetPath = this.getCargoTargetDir();
    const tauriTargetPathExists = await fsExtra.pathExists(tauriTargetPath);

    if (!IS_MAC && !tauriTargetPathExists) {
      logger.warn('✼ The first use requires installing system dependencies.');
      logger.warn('✼ See more in https://tauri.app/start/prerequisites/.');
    }

    ensureRustEnv();

    if (
      IS_WIN &&
      this.options.targets !== 'arm64' &&
      this.options.windowsToolchain !== 'gnu' &&
      !hasWindowsMsvcBuildTools() &&
      hasWindowsGnuToolchain()
    ) {
      logger.warn(
        '✼ No Visual Studio Build Tools detected, but a MinGW/GNU toolchain (gcc) is available.',
      );
      logger.warn(
        '✼ If the build fails to link, retry with --windows-toolchain gnu.',
      );
    }

    if (!checkRustInstalled()) {
      if (!isInteractive()) {
        throw new PakeError('Rust required to package your webapp.', {
          code: 'ENV_MISSING',
          hint: 'Install Rust via https://rustup.rs, then rerun the same command.',
        });
      }

      const res = await prompts({
        type: 'confirm',
        message: 'Rust not detected. Install now?',
        name: 'value',
      });

      if (res.value) {
        await installRust();
      } else {
        throw new PakeError('Rust required to package your webapp.', {
          code: 'ENV_MISSING',
          hint: 'Install Rust via https://rustup.rs, then rerun the same command.',
        });
      }
    }

    const useCnMirror = isCnMirrorEnabled();
    await configureCargoRegistry(tauriSrcPath, useCnMirror);

    // Workspaces reuse installed dependencies. Reinstalling through their
    // node_modules link would mutate the shared CLI installation.
    if (await hasReadyTauriCli(npmDirectory)) {
      return;
    }

    // Dependencies may disappear after the workspace linked them. Reinstall
    // privately even in that case, without writing through to the source tree.
    const modules = path.join(npmDirectory, 'node_modules');
    if (
      npmDirectory !== packageDirectory &&
      (await fsExtra.lstat(modules).catch(() => null))?.isSymbolicLink()
    ) {
      await fsExtra.unlink(modules);
    }

    const spinner = getSpinner('Installing package...');
    const packageManager = await detectPackageManager();
    const timeout = getInstallTimeout();
    const buildEnv = getBuildEnvironment();

    // Show helpful message for first-time users
    if (!tauriTargetPathExists) {
      logger.info(
        process.platform === 'win32'
          ? '✺ First-time setup may take 10-15 minutes on Windows (compiling dependencies)...'
          : '✺ First-time setup may take 5-10 minutes (installing dependencies)...',
      );
    }

    if (useCnMirror) {
      logger.info(
        `✺ ${CN_MIRROR_ENV}=1 detected, using ${packageManager}/rsProxy CN mirror.`,
      );
    }

    try {
      await shellExec(getInstallCommand(packageManager, useCnMirror), timeout, {
        ...buildEnv,
        CI: 'true',
      });
      spinner.succeed(chalk.green('Package installed!'));
    } catch (error) {
      spinner.fail(chalk.red('Installation failed'));
      if (!useCnMirror) {
        logger.info(
          `✺ If downloads are slow in China, retry with ${CN_MIRROR_ENV}=1 to use CN mirrors.`,
        );
      }
      throw error;
    }

    if (!tauriTargetPathExists) {
      logger.warn(
        '✼ The first packaging may be slow, please be patient and wait, it will be faster afterwards.',
      );
    }
  }

  async build(url: string) {
    await this.buildAndCopy(url, this.options.targets);
  }

  async start(url: string) {
    logger.info('Pake dev server starting...');
    await mergeConfig(url, this.options, structuredClone(tauriConfig));

    const packageManager = await detectPackageManager();
    const configPath = path.join(
      npmDirectory,
      'src-tauri',
      '.pake',
      'tauri.conf.json',
    );

    const features = this.getBuildFeatures();
    const args = ['run', 'tauri'];
    if (packageManager === 'npm') args.push('--');
    args.push('dev', '--config', configPath);
    if (features.length > 0) args.push('--features', features.join(','));

    await shellExec({ executable: packageManager, args });
  }

  async buildAndCopy(url: string, target: string, logSuccess = true) {
    await this.prepareBuild(url);
    await this.runBuildCommand(
      this.getBuildCommand(await detectPackageManager()),
      target,
    );
    await this.copyBuildArtifacts(target, logSuccess);
  }

  protected async prepareBuild(url: string) {
    await mergeConfig(url, this.options, structuredClone(tauriConfig));
  }

  protected async runBuildCommand(buildCommand: ShellCommand, target: string) {
    // Build app
    const buildSpinner = getSpinner('Building app...');
    buildSpinner.stop();
    // Show static message to keep the status visible. Info, not warn: warn
    // entries feed the --json warnings array and this is a status line.
    logger.info('✸ Building app...');

    const baseEnv = getBuildEnvironment();
    const isWindowsGnuBuild =
      process.platform === 'win32' && this.options.windowsToolchain === 'gnu';
    let buildEnv: Record<string, string> = {
      ...(baseEnv ?? {}),
      ...getPanicStrategyEnvironment(),
      ...(isWindowsGnuBuild ? getWindowsGnuBuildEnvironment() : {}),
      ...(process.env.NO_STRIP ? { NO_STRIP: process.env.NO_STRIP } : {}),
    };

    const resolveExecEnv = () =>
      Object.keys(buildEnv).length > 0 ? buildEnv : undefined;

    const isLinuxAppImage =
      process.platform === 'linux' && target === 'appimage';

    // AppImage builds can fail at the linuxdeploy strip step on glibc 2.38+.
    // A real failure now prints full guidance, so only hint in debug mode.
    if (isLinuxAppImage && !buildEnv.NO_STRIP && this.options.debug) {
      logger.warn(
        '⚠ AppImage strip step can fail on glibc 2.38+; Pake will auto-retry with NO_STRIP=1.',
      );
    }

    const buildTimeout = getBuildTimeout();

    try {
      await shellExec(buildCommand, buildTimeout, resolveExecEnv());
    } catch (error) {
      if (!isLinuxAppImage) {
        throw error;
      }

      // linuxdeploy's diagnostics stream to the terminal (stdio: 'inherit') and
      // never reach error.message, so we cannot classify the cause. strip is the
      // most common AppImage failure, so retry once with NO_STRIP=1; if that
      // (or an already-NO_STRIP run) still fails, surface all known causes.
      if (buildEnv.NO_STRIP) {
        (error as Error).message += APPIMAGE_FAILURE_GUIDANCE;
        throw error;
      }

      logger.warn(
        '⚠ AppImage build failed, retrying once with NO_STRIP=1 (common glibc 2.38+ strip issue).',
      );
      buildEnv = { ...buildEnv, NO_STRIP: '1' };
      try {
        await shellExec(buildCommand, buildTimeout, resolveExecEnv());
      } catch (retryError) {
        (retryError as Error).message += APPIMAGE_FAILURE_GUIDANCE;
        throw retryError;
      }
    }
  }

  protected async copyBuildArtifacts(target: string, logSuccess = true) {
    const { name = 'pake-app' } = this.options;
    // With --no-bundle there is no installer to copy; surface the raw
    // executable the build produced instead.
    if (this.options.bundle === false) {
      await this.copyRawBinary(npmDirectory, name);
      await this.recordArtifact(this.getRawBinaryPath(name), 'binary');
      if (logSuccess) {
        logger.success('✔ Build success!');
        logger.success(
          '✔ Raw binary located in',
          path.resolve(this.getRawBinaryPath(name)),
        );
      }
      return;
    }

    // Copy app
    const fileName = this.getFileName();
    const fileType = this.getFileType(target);
    const appPath = this.getBuildAppPath(npmDirectory, fileName, fileType);
    const distPath = path.resolve(`${name}.${fileType}`);
    await fsExtra.copy(appPath, distPath);
    await this.recordArtifact(distPath, fileType);

    // Copy raw binary if requested
    if (this.options.keepBinary) {
      await this.copyRawBinary(npmDirectory, name);
      await this.recordArtifact(this.getRawBinaryPath(name), 'binary');
    }

    await fsExtra.remove(appPath);
    if (logSuccess) {
      logger.success('✔ Build success!');
      logger.success('✔ App installer located in', distPath);
    }

    // Log binary location if preserved
    if (this.options.keepBinary) {
      const binaryPath = this.getRawBinaryPath(name);
      logger.success('✔ Raw binary located in', path.resolve(binaryPath));
    }

    if (IS_MAC && fileType === 'app' && this.options.install) {
      await this.installAppToApplications(distPath, name);
    }
  }

  private async installAppToApplications(
    appBundlePath: string,
    appName: string,
  ): Promise<void> {
    try {
      logger.info(`- Installing ${appName} to /Applications...`);

      const appBundleName = path.basename(appBundlePath);
      const appDest = path.join('/Applications', appBundleName);

      if (await fsExtra.pathExists(appDest)) {
        logger.warn(
          `  Existing ${appBundleName} in /Applications will be replaced.`,
        );
      }

      // fsExtra.move uses fs.rename (atomic on same filesystem) and falls back
      // to copy+remove only when moving across volumes.
      await fsExtra.move(appBundlePath, appDest, { overwrite: true });

      // Keep the JSON result pointing at where the artifact actually lives.
      const movedFrom = path.resolve(appBundlePath);
      for (const artifact of this.artifacts) {
        if (artifact.path === movedFrom) {
          artifact.path = appDest;
        }
      }

      logger.success(
        `✔ ${appBundleName.replace(/\.app$/, '')} installed to /Applications`,
      );
    } catch (error) {
      logger.error(`✕ Failed to install ${appName}: ${error}`);
      logger.info(`  App bundle still available at: ${appBundlePath}`);
    }
  }

  protected getFileType(target: string): string {
    return target;
  }

  abstract getFileName(): string;

  protected static readonly ARCH_MAPPINGS: Record<
    string,
    Record<string, string>
  > = {
    darwin: {
      arm64: 'aarch64-apple-darwin',
      x64: 'x86_64-apple-darwin',
      universal: 'universal-apple-darwin',
    },
    win32: {
      arm64: 'aarch64-pc-windows-msvc',
      x64: 'x86_64-pc-windows-msvc',
    },
    linux: {
      arm64: 'aarch64-unknown-linux-gnu',
      x64: 'x86_64-unknown-linux-gnu',
    },
  };

  protected static readonly ARCH_DISPLAY_NAMES: Record<string, string> = {
    arm64: 'aarch64',
    x64: 'x64',
    universal: 'universal',
  };

  protected resolveTargetArch(requestedArch?: string): string {
    if (requestedArch === 'auto' || !requestedArch) {
      return process.arch;
    }
    return requestedArch;
  }

  protected getTauriTarget(
    arch: string,
    platform: NodeJS.Platform = process.platform,
  ): string | null {
    const platformMappings = BaseBuilder.ARCH_MAPPINGS[platform];
    if (!platformMappings) return null;
    return platformMappings[arch] || null;
  }

  protected getArchDisplayName(arch: string): string {
    return BaseBuilder.ARCH_DISPLAY_NAMES[arch] || arch;
  }

  protected buildBaseCommand(
    packageManager: string,
    configPath: string,
    target?: string,
  ): ShellCommand {
    const args = ['run', this.options.debug ? 'build:debug' : 'build'];
    if (packageManager === 'npm') args.push('--');
    args.push('-c', configPath);

    if (target) {
      args.push('--target', target);
    }

    // Enable verbose output in debug mode to help diagnose build issues.
    // This provides detailed logs from Tauri CLI and bundler tools.
    if (this.options.debug) {
      args.push('--verbose');
    }

    const features = this.getBuildFeatures();
    if (features.length > 0) {
      args.push('--features', features.join(','));
    }

    return { executable: packageManager, args };
  }

  protected getBuildFeatures(): string[] {
    const features = ['cli-build'];

    // Add macos-proxy feature for modern macOS (Darwin 23+ = macOS 14+)
    if (IS_MAC) {
      const macOSVersion = this.getMacOSMajorVersion();
      if (macOSVersion >= 23) {
        features.push('macos-proxy');
      }
    }

    return features;
  }

  protected getBuildCommand(packageManager: string = 'pnpm'): ShellCommand {
    // Use temporary config directory to avoid modifying source files
    const configPath = path.join(
      npmDirectory,
      'src-tauri',
      '.pake',
      'tauri.conf.json',
    );

    const fullCommand = this.buildBaseCommand(packageManager, configPath);

    // For macOS, use app bundles by default unless DMG is explicitly requested
    if (IS_MAC && this.options.targets === 'app') {
      fullCommand.args.push('--bundles', 'app');
    }

    return fullCommand;
  }

  protected getMacOSMajorVersion(): number {
    try {
      const release = os.release();
      const majorVersion = parseInt(release.split('.')[0], 10);
      return Number.isNaN(majorVersion) ? 0 : majorVersion;
    } catch {
      return 0; // Disable proxy feature if version detection fails
    }
  }

  protected getCargoTargetDir(): string {
    return process.env.CARGO_TARGET_DIR || path.join('src-tauri', 'target');
  }

  protected resolveBuildPath(npmDirectory: string, buildPath: string): string {
    return path.isAbsolute(buildPath)
      ? buildPath
      : path.join(npmDirectory, buildPath);
  }

  protected getBasePath(): string {
    const basePath = this.options.debug ? 'debug' : 'release';
    return path.join(this.getCargoTargetDir(), basePath, 'bundle');
  }

  protected getBuildAppPath(
    npmDirectory: string,
    fileName: string,
    fileType: string,
  ): string {
    // For app bundles on macOS, the directory is 'macos', not 'app'
    const bundleDir =
      fileType.toLowerCase() === 'app' ? 'macos' : fileType.toLowerCase();
    return path.join(
      this.resolveBuildPath(npmDirectory, this.getBasePath()),
      bundleDir,
      `${fileName}.${fileType}`,
    );
  }

  /**
   * Copy raw binary file to output directory
   */
  protected async copyRawBinary(
    npmDirectory: string,
    appName: string,
  ): Promise<void> {
    const binaryPath = this.getRawBinarySourcePath(npmDirectory, appName);
    const outputPath = this.getRawBinaryPath(appName);

    if (await fsExtra.pathExists(binaryPath)) {
      await fsExtra.copy(binaryPath, outputPath);
      // Make binary executable on Unix-like systems
      if (process.platform !== 'win32') {
        await fsExtra.chmod(outputPath, 0o755);
      }
    } else {
      logger.warn(`✼ Raw binary not found at ${binaryPath}, skipping...`);
    }
  }

  /**
   * Get the source path of the raw binary file in the build directory
   */
  protected getRawBinarySourcePath(
    npmDirectory: string,
    appName: string,
  ): string {
    const basePath = this.options.debug ? 'debug' : 'release';
    const binaryName = this.getBinaryName(appName);

    // Handle cross-platform builds
    if (this.options.multiArch || this.hasArchSpecificTarget()) {
      return path.join(
        this.resolveBuildPath(npmDirectory, this.getArchSpecificPath()),
        basePath,
        binaryName,
      );
    }

    return path.join(
      this.resolveBuildPath(npmDirectory, this.getCargoTargetDir()),
      basePath,
      binaryName,
    );
  }

  /**
   * Get the output path for the raw binary file
   */
  protected getRawBinaryPath(appName: string): string {
    const extension = process.platform === 'win32' ? '.exe' : '';
    const suffix = process.platform === 'win32' ? '' : '-binary';
    return `${appName}${suffix}${extension}`;
  }

  /**
   * Get the binary name based on app name and platform
   */
  protected getBinaryName(appName: string): string {
    const extension = process.platform === 'win32' ? '.exe' : '';

    // Use unique binary name for all platforms to avoid conflicts
    const nameToUse =
      process.platform === 'linux'
        ? generateLinuxPackageName(appName)
        : generateIdentifierSafeName(appName);
    return `pake-${nameToUse}${extension}`;
  }

  /**
   * Check if this build has architecture-specific target
   */
  protected hasArchSpecificTarget(): boolean {
    return false; // Override in subclasses if needed
  }

  /**
   * Get architecture-specific path for binary
   */
  protected getArchSpecificPath(): string {
    return this.getCargoTargetDir(); // Override in subclasses if needed
  }
}
