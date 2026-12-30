import os from 'os';
import path from 'path';
import fsExtra from 'fs-extra';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_PAKE_OPTIONS } from '../../bin/defaults';
import { buildIcoFromPngBuffers } from '../../bin/utils/ico';
import type { PakeAppOptions, PakeTauriConfig } from '../../bin/types';

const tempDirs: string[] = [];

async function makeTempDir() {
  const tempDir = await fsExtra.mkdtemp(path.join(os.tmpdir(), 'pake-icon-'));
  tempDirs.push(tempDir);
  return tempDir;
}

async function makePngIcon(size: number): Promise<string> {
  const tempDir = await makeTempDir();
  const iconPath = path.join(tempDir, `icon-${size}.png`);
  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 40, g: 120, b: 220, alpha: 1 },
    },
  })
    .png()
    .toFile(iconPath);
  return iconPath;
}

async function importLinuxIconModule() {
  vi.resetModules();
  vi.doMock('@/utils/platform', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/utils/platform')>()),
    IS_MAC: false,
    IS_WIN: false,
    IS_LINUX: true,
  }));
  return await import('../../bin/options/icon');
}

function makeOptions(icon: string): PakeAppOptions {
  return {
    ...DEFAULT_PAKE_OPTIONS,
    identifier: 'com.pake.test',
    name: 'Linux App',
    icon,
  };
}

function bitmapFrame(
  size: number,
  depth: number,
  palette: number[],
  bottom: number[],
  top = bottom,
): Buffer {
  const stride = Math.ceil((size * depth) / 32) * 4;
  const maskStride = Math.ceil(size / 32) * 4;
  const pixelStart = 40 + palette.length;
  const frame = Buffer.alloc(pixelStart + (stride + maskStride) * size);
  frame.writeUInt32LE(40, 0);
  frame.writeInt32LE(size, 4);
  frame.writeInt32LE(size * 2, 8);
  frame.writeUInt16LE(1, 12);
  frame.writeUInt16LE(depth, 14);
  frame.writeUInt32LE(palette.length / 4, 32);
  Buffer.from(palette).copy(frame, 40);
  for (let row = 0; row < size; row++) {
    Buffer.from(row === size - 1 ? top : bottom).copy(
      frame,
      pixelStart + row * stride,
    );
  }
  return frame;
}

function encodeIco(size: number, frames: { depth: number; data: Buffer }[]) {
  const ico = buildIcoFromPngBuffers(
    frames.map(({ data }) => ({ size, png: data })),
  );
  frames.forEach(({ depth }, index) =>
    ico.writeUInt16LE(depth, 12 + index * 16),
  );
  return ico;
}

describe('Linux icon handling', () => {
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.doUnmock('@/utils/platform');
    vi.resetModules();
    await Promise.all(tempDirs.splice(0).map((dir) => fsExtra.remove(dir)));
  });

  it('keeps a 512px PNG icon without reconverting it', async () => {
    const sourceIcon = await makePngIcon(512);
    const { handleIcon } = await importLinuxIconModule();

    await expect(handleIcon(makeOptions(sourceIcon))).resolves.toBe(sourceIcon);
  });

  it('converts a non-512px PNG icon to a Linux bundle-ready icon', async () => {
    const sourceIcon = await makePngIcon(128);
    const { handleIcon } = await importLinuxIconModule();

    const result = await handleIcon(makeOptions(sourceIcon));
    const metadata = await sharp(result).metadata();
    const generatedRoot = path.dirname(path.dirname(result));
    tempDirs.push(generatedRoot);

    expect(result).not.toBe(sourceIcon);
    expect(path.basename(result)).toBe('linux-app_512.png');
    expect(metadata.width).toBe(512);
    expect(metadata.height).toBe(512);
  });

  it('converts the largest PNG frame in an ICO into the Linux app icon', async () => {
    const sourcePng = await makePngIcon(32);
    const sourceIco = path.join(path.dirname(sourcePng), 'logo.ICO');
    await fsExtra.writeFile(
      sourceIco,
      buildIcoFromPngBuffers([
        {
          size: 16,
          png: await sharp(sourcePng).negate().resize(16, 16).png().toBuffer(),
        },
        { size: 32, png: await fsExtra.readFile(sourcePng) },
      ]),
    );
    const { handleIcon } = await importLinuxIconModule();
    const control = await handleIcon(makeOptions(sourcePng));
    const result = await handleIcon(makeOptions(sourceIco));
    tempDirs.push(path.dirname(path.dirname(control)));
    expect(path.basename(result)).toBe('linux-app_512.png');
    tempDirs.push(path.dirname(path.dirname(result)));
    expect(await fsExtra.readFile(result)).toEqual(
      await fsExtra.readFile(control),
    );
  });

  it.each([
    [1, [0x40], [0x80], 0],
    [4, [0x01], [0x10], 0],
    [8, [0, 1], [1, 0], 0],
    [24, [0, 0, 255, 255, 0, 0], [255, 0, 0, 0, 0, 255], 0],
    [32, [0, 0, 255, 0, 255, 0, 0, 0], [255, 0, 0, 0, 0, 0, 255, 0], 0],
    [32, [0, 0, 255, 128, 255, 0, 0, 0], [255, 0, 0, 0, 0, 0, 255, 128], 128],
  ] as const)(
    'converts a %ibit BMP frame with correct colors and alpha (%j %j %i)',
    async (depth, bottom, top, alpha) => {
      const source = path.join(await makeTempDir(), 'logo.ico');
      const palette = depth <= 8 ? [0, 0, 255, 0, 255, 0, 0, 0] : [];
      const frame = bitmapFrame(2, depth, palette, [...bottom], [...top]);
      frame[frame.length - 8] = alpha ? 0xc0 : 0x40;
      frame[frame.length - 4] = 0x80;
      await fsExtra.writeFile(source, encodeIco(2, [{ depth, data: frame }]));

      const { handleIcon } = await importLinuxIconModule();
      const result = await handleIcon(makeOptions(source));
      expect(path.basename(result)).toBe('linux-app_512.png');
      tempDirs.push(path.dirname(path.dirname(result)));

      const red = [255, 0, 0, alpha || 255];
      const clear = [0, 0, 255, 0];
      const reference = await sharp(
        Buffer.from([...clear, ...red, ...red, ...clear]),
        {
          raw: { width: 2, height: 2, channels: 4 },
        },
      )
        .resize(512, 512)
        .raw()
        .toBuffer();
      const generated = await sharp(result).raw().toBuffer();
      expect(generated.equals(reference)).toBe(true);
    },
  );

  it.each([
    [48, [4, 8, 32]],
    [16, [1, 32]],
    [31, [8, 32, 24]],
    [64, [24, 32]],
    [48, [32, 8, 4]],
    [32, [8, 32], true],
    [32, [32, 8], true],
  ] as const)(
    'uses the highest color depth at %ipx (%j)',
    async (size, depths, unspecified = false) => {
      const source = path.join(await makeTempDir(), 'depth.ico');
      const frames = depths.map((depth) => ({
        depth: unspecified ? 0 : depth,
        data:
          depth === 32
            ? bitmapFrame(
                size,
                depth,
                [],
                Array.from({ length: size }, () => [0, 0, 255, 128]).flat(),
              )
            : bitmapFrame(size, depth, depth <= 8 ? [255, 0, 0, 0] : [], []),
      }));
      await fsExtra.writeFile(source, encodeIco(size, frames));

      const { handleIcon } = await importLinuxIconModule();
      const result = await handleIcon(makeOptions(source));
      expect(path.basename(result)).toBe('linux-app_512.png');
      tempDirs.push(path.dirname(path.dirname(result)));
      const pixel = await sharp(result)
        .extract({ left: 256, top: 256, width: 1, height: 1 })
        .raw()
        .toBuffer();
      expect([...pixel]).toEqual([255, 0, 0, 128]);
    },
  );

  it('warns and keeps the default for a fully masked BMP in --icon', async () => {
    const source = path.join(await makeTempDir(), 'empty.ico');
    const data = bitmapFrame(32, 32, [], []);
    data.fill(0xff, 40 + 32 * 32 * 4);
    await fsExtra.writeFile(source, encodeIco(32, [{ depth: 32, data }]));
    const { handleIcon } = await importLinuxIconModule();
    const { default: logger } = await import('../../bin/options/logger');
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const icon = await handleIcon(makeOptions(source));
    expect(icon).toBe(source);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('ICO frame is fully transparent'),
    );
    const { mergeIcons } = await import('../../bin/helpers/merge');
    const config = { bundle: {}, app: {}, pake: {} } as PakeTauriConfig;
    await mergeIcons(
      makeOptions(icon),
      'Linux App',
      config,
      'linux',
      'linux-app',
    );
    expect(config.bundle.icon).toEqual(['png/icon_512.png']);
  });

  it.each([0, 1, 3])(
    'warns and tries the next favicon for ICO alpha %i',
    async (alpha) => {
      const empty = await sharp({
        create: {
          width: 32,
          height: 32,
          channels: 4,
          background: { r: 255, g: 0, b: 0, alpha: alpha / 255 },
        },
      })
        .png()
        .toBuffer();
      const ico = encodeIco(32, [{ depth: 32, data: empty }]);
      const png = await fsExtra.readFile(await makePngIcon(32));
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(new Response(ico))
          .mockResolvedValueOnce(new Response(png))
          .mockImplementation(async () => new Response(null, { status: 404 })),
      );
      const { handleIcon } = await importLinuxIconModule();
      const { default: logger } = await import('../../bin/options/logger');
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
      const result = await handleIcon(makeOptions(''), 'https://example.com');
      expect(path.basename(result)).toBe('linux-app_512.png');
      tempDirs.push(path.dirname(path.dirname(result)));
      expect((await sharp(result).stats()).isOpaque).toBe(true);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('ICO frame is fully transparent'),
      );
    },
  );

  it('rejects an ICO whose only faint pixel disappears at 512px', async () => {
    const size = 2048;
    const pixels = Buffer.alloc(size * size * 4);
    pixels[((size / 2) * size + size / 2) * 4 + 3] = 8;
    const png = await sharp(pixels, {
      raw: { width: size, height: size, channels: 4 },
    })
      .png()
      .toBuffer();
    const source = path.join(await makeTempDir(), 'faint.ico');
    await fsExtra.writeFile(
      source,
      encodeIco(size, [{ depth: 32, data: png }]),
    );
    const { readIcoAsPng } = await import('../../bin/utils/ico');
    expect(await readIcoAsPng(source)).toEqual(png);
    const { handleIcon } = await importLinuxIconModule();
    const { default: logger } = await import('../../bin/options/logger');
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    expect(await handleIcon(makeOptions(source))).toBe(source);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('ICO frame is fully transparent'),
    );
  });

  it.each([4, 128, 255])(
    'keeps a one-pixel line at alpha %i',
    async (alpha) => {
      const pixels = Buffer.alloc(32 * 32 * 4);
      for (let x = 0; x < 32; x++) pixels[(16 * 32 + x) * 4 + 3] = alpha;
      const png = await sharp(pixels, {
        raw: { width: 32, height: 32, channels: 4 },
      })
        .png()
        .toBuffer();
      const source = path.join(await makeTempDir(), 'line.ico');
      await fsExtra.writeFile(
        source,
        encodeIco(32, [{ depth: 32, data: png }]),
      );
      const { handleIcon } = await importLinuxIconModule();
      const result = await handleIcon(makeOptions(source));
      expect(path.basename(result)).toBe('linux-app_512.png');
      tempDirs.push(path.dirname(path.dirname(result)));
    },
  );

  it('compares PNG and BMP depths when both directory fields are zero', async () => {
    const input = await makePngIcon(32);
    const source = path.join(path.dirname(input), 'mixed.ico');
    const png = await fsExtra.readFile(input);
    await fsExtra.writeFile(
      source,
      encodeIco(32, [
        { depth: 0, data: bitmapFrame(32, 8, [255, 0, 0, 0], []) },
        { depth: 0, data: png },
      ]),
    );
    const { readIcoAsPng } = await import('../../bin/utils/ico');
    expect(await readIcoAsPng(source)).toEqual(png);
  });

  it('still accepts a PNG file named .ico', async () => {
    const sourcePng = await makePngIcon(32);
    const sourceIco = path.join(path.dirname(sourcePng), 'logo.ico');
    await fsExtra.copyFile(sourcePng, sourceIco);
    const { handleIcon } = await importLinuxIconModule();
    const control = await handleIcon(makeOptions(sourcePng));
    const result = await handleIcon(makeOptions(sourceIco));
    expect(path.basename(result)).toBe('linux-app_512.png');
    tempDirs.push(
      path.dirname(path.dirname(control)),
      path.dirname(path.dirname(result)),
    );
    expect(await fsExtra.readFile(result)).toEqual(
      await fsExtra.readFile(control),
    );
  });

  it.each([
    ['overlapping directory', 'frame overlaps the directory'],
    ['short header', 'bitmap header'],
    ['unsupported header size', 'bitmap header'],
    ['mismatched width', 'bitmap header'],
    ['mismatched height', 'bitmap header'],
    ['invalid planes', 'bitmap header'],
    ['compression', 'bitmap header'],
    ['truecolor palette', 'bitmap palette'],
    ['unsupported depth', 'bitmap depth'],
    ['too many palette entries', 'bitmap palette'],
    ['out-of-range index', 'bitmap palette index'],
    ['truncated pixels', 'Truncated ICO bitmap'],
    ['missing mask and alpha', 'missing transparency data'],
  ])('rejects an ICO with %s', async (kind, reason) => {
    const indexed =
      kind === 'too many palette entries' || kind === 'out-of-range index';
    const depth = indexed ? 1 : 32;
    let frame = bitmapFrame(2, depth, indexed ? [0, 0, 255, 0] : [], [0x80]);
    switch (kind) {
      case 'short header':
        frame = frame.subarray(0, 39);
        break;
      case 'unsupported header size':
        frame.writeUInt32LE(108, 0);
        break;
      case 'mismatched height':
        frame.writeInt32LE(2, 8);
        break;
      case 'invalid planes':
        frame.writeUInt16LE(2, 12);
        break;
      case 'compression':
        frame.writeUInt32LE(3, 16);
        break;
      case 'truecolor palette':
        frame.writeUInt32LE(1, 32);
        break;
      case 'mismatched width':
        frame.writeInt32LE(3, 4);
        break;
      case 'unsupported depth':
        frame.writeUInt16LE(16, 14);
        break;
      case 'too many palette entries':
        frame.writeUInt32LE(3, 32);
        break;
      case 'truncated pixels':
        frame = frame.subarray(0, 42);
        break;
      case 'missing mask and alpha':
        frame = frame.subarray(0, frame.length - 8);
        break;
    }
    const ico = encodeIco(2, [{ depth, data: frame }]);
    if (kind === 'overlapping directory') ico.writeUInt32LE(0, 18);
    const source = path.join(await makeTempDir(), 'invalid.ico');
    await fsExtra.writeFile(source, ico);
    const { processIcon } = await importLinuxIconModule();
    const { default: iconLogger } = await import('../../bin/options/logger');
    const warn = vi.spyOn(iconLogger, 'warn').mockImplementation(() => {});
    try {
      await expect(processIcon(source, 'Linux App')).resolves.toBe(source);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(reason));
    } finally {
      warn.mockRestore();
    }
  });

  it.each([1, 32])(
    'converts a %ibit BMP with implicit bitmap data',
    async (depth) => {
      const indexed = depth === 1;
      let frame = bitmapFrame(
        2,
        depth,
        indexed ? [0, 0, 255, 0, 255, 0, 0, 0] : [],
        indexed ? [0x00] : [0, 0, 255, 128, 0, 0, 255, 128],
      );
      if (indexed) frame.writeUInt32LE(0, 32);
      else frame = frame.subarray(0, frame.length - 8);
      const source = path.join(await makeTempDir(), 'logo.ico');
      await fsExtra.writeFile(source, encodeIco(2, [{ depth, data: frame }]));
      const { processIcon } = await importLinuxIconModule();
      const result = await processIcon(source, 'Linux App');
      expect(result && path.basename(result)).toBe('linux-app_512.png');
      tempDirs.push(path.dirname(path.dirname(result!)));
      const pixel = await sharp(result!)
        .extract({ left: 256, top: 256, width: 1, height: 1 })
        .raw()
        .toBuffer();
      expect([...pixel]).toEqual([255, 0, 0, indexed ? 255 : 128]);
    },
  );

  it('warns on a corrupt ICO and leaves it for the existing bundle fallback', async () => {
    const source = path.join(await makeTempDir(), 'broken.ico');
    await fsExtra.writeFile(source, Buffer.from([0, 0, 1, 0, 1, 0]));
    const { processIcon } = await importLinuxIconModule();
    const { default: iconLogger } = await import('../../bin/options/logger');
    const warn = vi.spyOn(iconLogger, 'warn').mockImplementation(() => {});
    try {
      await expect(processIcon(source, 'Linux App')).resolves.toBe(source);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Icon format conversion failed:'),
      );
    } finally {
      warn.mockRestore();
    }
  });
});
