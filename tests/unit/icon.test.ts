import fs from 'fs';
import fsExtra from 'fs-extra';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import http from 'http';

const execaMock = vi.hoisted(() => vi.fn());

vi.mock('execa', () => ({
  execa: execaMock,
}));

import { downloadIcon, generateMacOSIcns, handleIcon } from '@/options/icon';
import {
  buildIcoFromPngBuffers,
  readIcoAsPng,
  WIN_STANDARD_ICO_SIZES,
} from '@/utils/ico';
import { getIconSourcePriority } from '@/utils/icon-source';
import { beginBuildCancellation } from '@/utils/build-workspace';
import { DEFAULT_PAKE_OPTIONS } from '@/defaults';

const downloadedIconPaths: string[] = [];
const generatedIconDirs: string[] = [];

it('keeps the download deadline active until the response body completes', async () => {
  let bodyCompleted = false;
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'image/png' });
    response.flushHeaders();
    const timer = setTimeout(() => {
      bodyCompleted = true;
      response.end('x');
    }, 500);
    response.on('close', () => clearTimeout(timer));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as import('net').AddressInfo).port;
    expect(
      await downloadIcon(`http://127.0.0.1:${port}/icon`, false, 50),
    ).toBeNull();
    expect(bodyCompleted).toBe(false);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it.each(['SIGINT', 'SIGTERM'] as const)(
  'cancels an in-flight icon response on %s',
  async (signal) => {
    let requestStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      requestStarted = resolve;
    });
    const server = http.createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.flushHeaders();
      requestStarted();
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const endCancellation = beginBuildCancellation();
    try {
      const port = (server.address() as import('net').AddressInfo).port;
      const download = downloadIcon(
        `http://127.0.0.1:${port}/icon`,
        false,
        2000,
      );
      const cancelled = expect(download).rejects.toThrow(
        `Build cancelled (${signal}).`,
      );
      await started;
      const cancelledAt = performance.now();
      process.emit(signal, signal);
      await cancelled;
      expect(performance.now() - cancelledAt).toBeLessThan(1000);
    } finally {
      endCancellation();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);

it('does not try another favicon source after the build is cancelled', async () => {
  const endCancellation = beginBuildCancellation();
  const fetchMock = vi.fn(async () => {
    process.emit('SIGINT', 'SIGINT');
    throw new Error('Request interrupted');
  });
  vi.stubGlobal('fetch', fetchMock);
  try {
    await expect(
      handleIcon(
        {
          ...DEFAULT_PAKE_OPTIONS,
          name: 'CancelProbe',
          identifier: 'com.pake.cancelprobe',
        },
        'https://example.com',
      ),
    ).rejects.toThrow('Build cancelled (SIGINT).');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    endCancellation();
  }
});

it('starts the next favicon source while a slow one is still waiting', async () => {
  // Keep real file lookups off the fake clock: no cached icon, default ICO available.
  vi.spyOn(fsExtra, 'pathExists').mockImplementation(
    async (file) => path.basename(file) === 'icon_256.ico',
  );
  const signals: AbortSignal[] = [];
  let overlapped = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { signal: AbortSignal }) => {
      signals.push(init.signal);
      if (signals.length === 2) overlapped = !signals[0].aborted;
      if (signals.length > 2) return new Response('', { status: 404 });
      return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(new Error('timed out')),
        );
      });
    }),
  );
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  try {
    const start = Date.now();
    const lookup = handleIcon(
      {
        ...DEFAULT_PAKE_OPTIONS,
        name: 'SlowProbe',
        identifier: 'com.pake.slowprobe',
      },
      'https://example.com',
    );
    await Promise.all([lookup, vi.runAllTimersAsync()]);
    expect(overlapped).toBe(true);
    expect(Date.now() - start).toBeLessThanOrEqual(20_000);
    expect(signals.length).toBeGreaterThan(3);
  } finally {
    vi.useRealTimers();
  }
});

async function requestedIconUrls(url: string): Promise<string[]> {
  const fetchMock = vi.fn(async (_url: string) => {
    return new Response('', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  await handleIcon(
    {
      ...DEFAULT_PAKE_OPTIONS,
      name: 'OriginProbe',
      identifier: 'com.pake.originprobe',
    },
    url,
  );
  return fetchMock.mock.calls.map(([iconUrl]) => iconUrl);
}

it('asks a private host for its own favicon instead of public services', async () => {
  const dashboardIcon =
    'https://cdn.jsdelivr.net/gh/walkxcode/dashboard-icons/png/originprobe.png';
  expect(await requestedIconUrls('http://192.168.1.10:8096/web/')).toEqual([
    dashboardIcon,
    'http://192.168.1.10:8096/favicon.ico',
  ]);
  expect(await requestedIconUrls('http://localhost:3000')).toEqual([
    dashboardIcon,
    'http://localhost:3000/favicon.ico',
  ]);
});

it('keeps the port when it asks a public site for its favicon', async () => {
  const urls = await requestedIconUrls('https://example.com:8443/app');
  expect(urls).toContain('https://example.com:8443/favicon.ico');
  expect(urls).not.toContain('https://example.com/favicon.ico');
  expect(urls.some((url) => url.startsWith('https://favicon.is/'))).toBe(true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();

  while (downloadedIconPaths.length > 0) {
    const iconPath = downloadedIconPaths.pop();
    if (!iconPath) {
      continue;
    }

    const tempDir = path.dirname(iconPath);
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  while (generatedIconDirs.length > 0) {
    const tempDir = generatedIconDirs.pop();
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
});

describe('generateMacOSIcns', () => {
  async function macIconModule() {
    vi.resetModules();
    vi.doMock('@/utils/platform', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@/utils/platform')>()),
      IS_MAC: true,
      IS_LINUX: false,
      IS_WIN: false,
    }));
    return import('@/options/icon');
  }

  afterEach(() => {
    vi.doUnmock('@/utils/platform');
    vi.resetModules();
    execaMock.mockReset();
  });

  it('warns if rounding clips all visible ICO pixels on macOS', async () => {
    const pixels = Buffer.alloc(64 * 64 * 4);
    pixels[3] = 255;
    const png = await sharp(pixels, {
      raw: { width: 64, height: 64, channels: 4 },
    })
      .png()
      .toBuffer();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pake-corner-'));
    generatedIconDirs.push(dir);
    const ico = path.join(dir, 'corner.ico');
    fs.writeFileSync(ico, buildIcoFromPngBuffers([{ size: 64, png }]));
    const { processIcon } = await macIconModule();
    const { default: logger } = await import('@/options/logger');
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    expect(await processIcon(ico, 'Mac App')).toBe(ico);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('ICO frame is fully transparent'),
    );
    expect(execaMock).not.toHaveBeenCalled();
  });

  it('uses the decoded ICO for the macOS app icon', async () => {
    const ico = path.resolve('src-tauri/png/icon_256.ico');
    const { processIcon } = await macIconModule();
    execaMock.mockImplementationOnce(
      async (_command: string, args: string[]) => {
        generatedIconDirs.push(path.dirname(path.dirname(args[2])));
        expect(await fsExtra.readdir(args[2])).toHaveLength(10);
        const icon = sharp(path.join(args[2], 'icon_512x512@2x.png'));
        const { width, height } = await icon.metadata();
        expect([width, height]).toEqual([1024, 1024]);
        expect((await icon.stats()).isOpaque).toBe(false);
        await fsExtra.writeFile(args[4], 'iconutil fixture');
      },
    );
    const result = await processIcon(ico, 'Mac App');
    expect(result && path.basename(result)).toBe('mac_app.icns');
    expect(execaMock).toHaveBeenCalledWith(
      '/usr/bin/iconutil',
      expect.any(Array),
    );
  });

  it('builds a complete iconset before calling the system converter', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pake-icns-'));
    generatedIconDirs.push(tempDir);
    const sourcePath = path.join(tempDir, 'source.svg');
    fs.writeFileSync(
      sourcePath,
      '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="#123456"/></svg>',
    );

    const expectedSizes = new Map([
      ['icon_16x16.png', 16],
      ['icon_16x16@2x.png', 32],
      ['icon_32x32.png', 32],
      ['icon_32x32@2x.png', 64],
      ['icon_128x128.png', 128],
      ['icon_128x128@2x.png', 256],
      ['icon_256x256.png', 256],
      ['icon_256x256@2x.png', 512],
      ['icon_512x512.png', 512],
      ['icon_512x512@2x.png', 1024],
    ]);

    execaMock.mockImplementation(async (command: string, args: string[]) => {
      expect(command).toBe('/usr/bin/iconutil');
      expect(args.slice(0, 2)).toEqual(['-c', 'icns']);

      const iconsetPath = args[2];
      const outputPath = args[4];
      expect(fs.readdirSync(iconsetPath).sort()).toEqual(
        [...expectedSizes.keys()].sort(),
      );

      for (const [fileName, size] of expectedSizes) {
        const metadata = await sharp(
          path.join(iconsetPath, fileName),
        ).metadata();
        expect(metadata.width).toBe(size);
        expect(metadata.height).toBe(size);
      }

      fs.writeFileSync(outputPath, 'test-icns');
      return { exitCode: 0 };
    });

    const outputPath = await generateMacOSIcns(sourcePath, tempDir, 'example');

    expect(outputPath).toBe(path.join(tempDir, 'example.icns'));
    expect(fs.readFileSync(outputPath, 'utf8')).toBe('test-icns');
    expect(execaMock).toHaveBeenCalledTimes(1);
  });
});

it('draws a small SVG icon sharply', async () => {
  vi.resetModules();
  vi.doMock('@/utils/platform', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/utils/platform')>()),
    IS_MAC: false,
    IS_LINUX: true,
    IS_WIN: false,
  }));
  try {
    const { processIcon } = await import('@/options/icon');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pake-svg-'));
    generatedIconDirs.push(dir);
    const svg = path.join(dir, 'half.svg');
    fs.writeFileSync(
      svg,
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="12" height="24" fill="#f00"/></svg>',
    );
    const result = await processIcon(svg, 'Svg App');
    const alpha = await sharp(result!).extractChannel('alpha').raw().toBuffer();
    const row = alpha.subarray(256 * 512, 257 * 512);
    expect([row.length, row[250], row[261]]).toEqual([512, 255, 0]);
  } finally {
    vi.doUnmock('@/utils/platform');
    vi.resetModules();
  }
});

describe('icon source priority', () => {
  it('prefers dashboard-icons for matching public subdomain products', () => {
    expect(
      getIconSourcePriority('https://notebooklm.google.com/', 'NotebookLM'),
    ).toEqual(['dashboard', 'domain']);
  });

  it('prefers dashboard-icons for local or self-hosted hosts', () => {
    expect(
      getIconSourcePriority('https://grafana.mylab.local/', 'Grafana'),
    ).toEqual(['dashboard', 'domain']);
  });

  it('keeps domain-first lookup for public root domains', () => {
    expect(getIconSourcePriority('https://github.com/', 'GitHub')).toEqual([
      'domain',
      'dashboard',
    ]);
  });
});

describe('downloadIcon', () => {
  it('accepts svg icons when the response advertises image/svg+xml', async () => {
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">
        <rect width="128" height="128" rx="24" fill="#0f172a" />
        <circle cx="64" cy="64" r="36" fill="#38bdf8" />
      </svg>
    `;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: {
          get: (name: string) =>
            name === 'content-type' ? 'image/svg+xml; charset=utf-8' : null,
        },
        arrayBuffer: async () => new TextEncoder().encode(svg).buffer,
      }),
    );

    const iconPath = await downloadIcon(
      'https://cdn.example.com/icons/notebooklm.svg',
      false,
      1000,
    );

    expect(iconPath).toBeTruthy();
    expect(iconPath?.endsWith('.svg')).toBe(true);

    if (iconPath) {
      downloadedIconPaths.push(iconPath);
      expect(fs.existsSync(iconPath)).toBe(true);
      expect(fs.readFileSync(iconPath, 'utf-8')).toContain('<svg');
    }
  });

  it('rejects html responses that only contain inline svg markup', async () => {
    const html = `
      <!doctype html>
      <html>
        <body>
          <svg viewBox="0 0 16 16"></svg>
        </body>
      </html>
    `;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: {
          get: (name: string) =>
            name === 'content-type' ? 'text/html; charset=utf-8' : null,
        },
        arrayBuffer: async () => new TextEncoder().encode(html).buffer,
      }),
    );

    await expect(
      downloadIcon(
        'https://cdn.example.com/icons/not-an-icon.svg',
        false,
        1000,
      ),
    ).resolves.toBeNull();
  });
});

describe('Windows ICO icon handling', () => {
  async function winIconModule() {
    vi.resetModules();
    vi.doMock('@/utils/platform', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@/utils/platform')>()),
      IS_MAC: false,
      IS_LINUX: false,
      IS_WIN: true,
    }));
    const [iconModule, dirModule, loggerModule] = await Promise.all([
      import('@/options/icon'),
      import('@/utils/dir'),
      import('@/options/logger'),
    ]);
    return {
      ...iconModule,
      setBuildDirectory: dirModule.setBuildDirectory,
      packageDirectory: dirModule.packageDirectory,
      logger: loggerModule.default,
    };
  }

  function makeSolidDibIco(
    size: number,
    r: number,
    g: number,
    b: number,
    a = 255,
  ): Buffer {
    const stride = size * 4;
    const maskStride = Math.ceil(size / 32) * 4;
    const dib = Buffer.alloc(40 + (stride + maskStride) * size);
    dib.writeUInt32LE(40, 0);
    dib.writeInt32LE(size, 4);
    dib.writeInt32LE(size * 2, 8);
    dib.writeUInt16LE(1, 12);
    dib.writeUInt16LE(32, 14);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const offset = 40 + y * stride + x * 4;
        dib[offset] = b;
        dib[offset + 1] = g;
        dib[offset + 2] = r;
        dib[offset + 3] = a;
      }
    }
    return buildIcoFromPngBuffers([{ size, png: dib }]);
  }

  function parseIcoSizes(buffer: Buffer): number[] {
    const count = buffer.readUInt16LE(4);
    const sizes: number[] = [];
    for (let i = 0; i < count; i++) {
      const offset = 6 + i * 16;
      const width = buffer.readUInt8(offset) || 256;
      const height = buffer.readUInt8(offset + 1) || 256;
      sizes.push(Math.max(width, height));
    }
    return sizes;
  }

  afterEach(() => {
    vi.doUnmock('@/utils/platform');
    vi.resetModules();
  });

  it('uses a site favicon.ico on Windows during automatic icon discovery', async () => {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pake-win-ico-'));
    generatedIconDirs.push(workspace);
    const icoBytes = makeSolidDibIco(32, 220, 40, 30, 255);

    const { handleIcon, setBuildDirectory, packageDirectory } =
      await winIconModule();
    setBuildDirectory(workspace);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (requestUrl: string) => {
        if (requestUrl === 'http://192.168.1.10:8096/favicon.ico') {
          return new Response(new Uint8Array(icoBytes), {
            status: 200,
            headers: { 'content-type': 'image/x-icon' },
          });
        }
        return new Response('', { status: 404 });
      }),
    );

    try {
      const result = await handleIcon(
        {
          ...DEFAULT_PAKE_OPTIONS,
          name: 'Win Tool',
          identifier: 'com.pake.wintool',
        },
        'http://192.168.1.10:8096/web/',
      );

      expect(result).toBe(
        path.join(workspace, 'src-tauri', 'png', 'win_tool_256.ico'),
      );
      const output = fs.readFileSync(result);
      const sizes = parseIcoSizes(output);
      expect(sizes[0]).toBe(256);
      for (const expected of WIN_STANDARD_ICO_SIZES) {
        expect(sizes).toContain(expected);
      }

      const decoded = await readIcoAsPng(result);
      expect(decoded).not.toBeNull();
      const pixel = await sharp(decoded!)
        .extract({ left: 128, top: 128, width: 1, height: 1 })
        .raw()
        .toBuffer();
      expect([...pixel]).toEqual([220, 40, 30, 255]);
    } finally {
      setBuildDirectory(packageDirectory);
    }
  });

  it('uses a PNG-in-ICO favicon on Windows during automatic icon discovery', async () => {
    const workspace = fs.mkdtempSync(
      path.join(os.tmpdir(), 'pake-win-pngico-'),
    );
    generatedIconDirs.push(workspace);
    const pngFrame = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 4,
        background: { r: 20, g: 180, b: 90, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    const icoBytes = buildIcoFromPngBuffers([{ size: 64, png: pngFrame }]);

    const { handleIcon, setBuildDirectory, packageDirectory } =
      await winIconModule();
    setBuildDirectory(workspace);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (requestUrl: string) => {
        if (requestUrl === 'http://localhost:3000/favicon.ico') {
          return new Response(new Uint8Array(icoBytes), {
            status: 200,
            headers: { 'content-type': 'image/vnd.microsoft.icon' },
          });
        }
        return new Response('', { status: 404 });
      }),
    );

    try {
      const result = await handleIcon(
        {
          ...DEFAULT_PAKE_OPTIONS,
          name: 'Local App',
          identifier: 'com.pake.localapp',
        },
        'http://localhost:3000/',
      );

      expect(result).toBe(
        path.join(workspace, 'src-tauri', 'png', 'local_app_256.ico'),
      );
      const decoded = await readIcoAsPng(result);
      expect(decoded).not.toBeNull();
      const pixel = await sharp(decoded!)
        .extract({ left: 128, top: 128, width: 1, height: 1 })
        .raw()
        .toBuffer();
      expect([...pixel]).toEqual([20, 180, 90, 255]);
    } finally {
      setBuildDirectory(packageDirectory);
    }
  });

  it('skips a fully transparent favicon.ico on Windows', async () => {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pake-win-blank-'));
    generatedIconDirs.push(workspace);
    const defaultIco = path.join(workspace, 'src-tauri', 'png', 'icon_256.ico');
    fsExtra.outputFileSync(defaultIco, makeSolidDibIco(32, 0, 0, 0, 255));

    const transparentPng = await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 4,
        background: { r: 255, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toBuffer();
    const blankIco = buildIcoFromPngBuffers([
      { size: 32, png: transparentPng },
    ]);

    const { handleIcon, setBuildDirectory, packageDirectory, logger } =
      await winIconModule();
    setBuildDirectory(workspace);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});

    vi.stubGlobal(
      'fetch',
      vi.fn(async (requestUrl: string) => {
        if (requestUrl === 'http://localhost:3000/favicon.ico') {
          return new Response(new Uint8Array(blankIco), {
            status: 200,
            headers: { 'content-type': 'image/x-icon' },
          });
        }
        return new Response('', { status: 404 });
      }),
    );

    try {
      const result = await handleIcon(
        {
          ...DEFAULT_PAKE_OPTIONS,
          name: 'Blank Probe',
          identifier: 'com.pake.blankprobe',
        },
        'http://localhost:3000/',
      );

      expect(result).toBe(defaultIco);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('ICO frame is fully transparent'),
      );
    } finally {
      warn.mockRestore();
      setBuildDirectory(packageDirectory);
    }
  });
});
