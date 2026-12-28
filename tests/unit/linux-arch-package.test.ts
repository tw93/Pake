import path from 'path';
import os from 'node:os';
import fsExtra from 'fs-extra';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/dir', () => ({
  npmDirectory: process.cwd(),
  tauriConfigDirectory: path.join(process.cwd(), 'src-tauri', '.pake'),
}));
vi.mock('@/utils/shell', () => ({ shellExec: vi.fn() }));
vi.mock('@/builders/env', async (original) => ({
  ...(await original<object>()),
  detectPackageManager: async () => 'pnpm',
}));

import LinuxBuilder from '@/builders/LinuxBuilder';
import { shellExec } from '@/utils/shell';
import { DEFAULT_PAKE_OPTIONS } from '@/defaults';

describe('Arch package input', () => {
  const cwd = process.cwd();
  let output: string;
  let inputs: string[];

  beforeEach(async () => {
    output = await fsExtra.mkdtemp(path.join(os.tmpdir(), 'pake-output-'));
    process.chdir(output);
    await fsExtra.writeFile('demo.deb', 'old');
    inputs = [];
    vi.mocked(shellExec).mockImplementation(
      async ({ executable, args, cwd }) => {
        if (executable === 'ar') {
          inputs.push(args[1]);
          await fsExtra.ensureFile(path.join(cwd!, 'data.tar.gz'));
        } else if (executable === 'bsdtar') {
          await fsExtra.copy(inputs[0], args[2]);
        }
        return 0;
      },
    );
  });

  afterEach(async () => {
    process.chdir(cwd);
    vi.restoreAllMocks();
    await fsExtra.remove(output);
  });

  function fixture(targets: string, failDeb = false) {
    const builder = new LinuxBuilder({
      ...DEFAULT_PAKE_OPTIONS,
      name: 'demo',
      identifier: 'com.pake.demo',
      targets,
    });
    vi.spyOn(builder as any, 'prepareBuild').mockResolvedValue(undefined);
    vi.spyOn(builder as any, 'ensureArchPackagingTools').mockResolvedValue(
      undefined,
    );
    vi.spyOn(builder as any, 'getBuildAppPath').mockReturnValue('bundle');
    vi.spyOn(builder as any, 'runBuildCommand').mockImplementation(
      async (_, target) => {
        if (failDeb && target === 'deb') throw new Error('deb failed');
        if (target !== 'compile') await fsExtra.writeFile('bundle', 'new');
      },
    );
    return builder;
  }

  it('does not repack a stale deb when the requested deb fails', async () => {
    const builder = fixture('deb,zst', true);
    await expect(builder.build('https://example.com')).rejects.toThrow(
      'deb failed',
    );
    expect(inputs).toEqual([]);
    expect(await fsExtra.readFile('demo.deb', 'utf8')).toBe('old');
  });

  it('keeps independent outputs when deb and zst fail', async () => {
    const builder = fixture('deb,appimage,zst', true);
    await builder.build('https://example.com');
    expect(inputs).toEqual([]);
    expect(builder.getArtifacts().map((a) => a.format)).toEqual(['AppImage']);
  });

  it.each(['zst', 'deb,zst'])(
    'repacks only this build for %s',
    async (targets) => {
      const builder = fixture(targets);
      await builder.build('https://example.com');
      const outputs = builder.getArtifacts();
      const keepDeb = targets === 'deb,zst';
      expect(outputs.map((a) => a.format)).toEqual(
        keepDeb ? ['deb', 'zst'] : ['zst'],
      );
      const zst = outputs.find((file) => file.format === 'zst')!;
      expect(await fsExtra.readFile(zst.path, 'utf8')).toBe('new');
      expect(await fsExtra.readFile('demo.deb', 'utf8')).toBe(
        keepDeb ? 'new' : 'old',
      );
      if (!keepDeb) expect(await fsExtra.pathExists(inputs[0])).toBe(false);
    },
  );

  it('preserves an unrelated deb when Arch tools are missing', async () => {
    const builder = fixture('zst');
    vi.spyOn(builder as any, 'ensureArchPackagingTools').mockRejectedValue(
      new Error('no ar'),
    );
    await expect(builder.build('https://example.com')).rejects.toThrow('no ar');
    expect(await fsExtra.readFile('demo.deb', 'utf8')).toBe('old');
  });

  it('cleans only the private deb after extraction fails', async () => {
    const builder = fixture('zst');
    vi.mocked(shellExec).mockImplementationOnce(async ({ args }) => {
      inputs.push(args[1]);
      throw new Error('bad archive');
    });
    await expect(builder.build('https://example.com')).rejects.toThrow(
      'bad archive',
    );
    expect(await fsExtra.pathExists(inputs[0])).toBe(false);
    expect(await fsExtra.readFile('demo.deb', 'utf8')).toBe('old');
    expect(builder.getArtifacts()).toEqual([]);
  });
});

describe('Arch repacking workspace', () => {
  it('keeps concurrent extraction trees separate and cleans both after failure', async () => {
    const directories: string[] = [];
    let releaseExtractions: () => void = () => {};
    const bothStarted = new Promise<void>((resolve) => {
      releaseExtractions = resolve;
    });
    vi.mocked(shellExec).mockImplementation(async (command) => {
      if (command.executable === 'ar') {
        directories.push(command.cwd!);
        expect(command.args[0]).toBe('x');
        if (directories.length === 2) releaseExtractions();
        await bothStarted;
        throw new Error('fixture extraction failed');
      }
      return 0;
    });
    const makeBuilder = () => {
      const builder = new LinuxBuilder({
        ...DEFAULT_PAKE_OPTIONS,
        name: 'demo',
        targets: 'zst',
      } as any);
      vi.spyOn(builder as any, 'ensureArchPackagingTools').mockResolvedValue(
        undefined,
      );
      return builder;
    };
    const results = await Promise.allSettled([
      (makeBuilder() as any).createArchPackageFromDeb(
        'https://example.com',
        false,
      ),
      (makeBuilder() as any).createArchPackageFromDeb(
        'https://example.com',
        false,
      ),
    ]);
    expect(results.map((result) => result.status)).toEqual([
      'rejected',
      'rejected',
    ]);
    expect(directories).toHaveLength(2);
    expect(directories[0]).not.toBe(directories[1]);
    for (const directory of directories) {
      expect(await fsExtra.pathExists(path.dirname(directory))).toBe(false);
    }
  });
});
