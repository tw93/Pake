import path from 'path';
import fsExtra from 'fs-extra';

type Sharp = (typeof import('sharp'))['default'];

async function loadSharp(): Promise<Sharp> {
  return (await import('sharp')).default;
}

const ICO_HEADER_SIZE = 6;
const ICO_DIR_ENTRY_SIZE = 16;
const ICO_TYPE_ICON = 1;
// Standard Windows icon sizes covering tray (16/24/32), taskbar (32/48),
// shell (48/256) and high-DPI (128/256). Issue #1190.
export const WIN_STANDARD_ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;

type IcoEntry = {
  index: number;
  width: number;
  height: number;
  bitCount: number;
  bytesInRes: number;
  imageOffset: number;
  directory: Buffer;
  data: Buffer;
};

function decodeDimension(value: number): number {
  return value === 0 ? 256 : value;
}

function compareByPreferredSize(
  preferredSize: number,
): (a: IcoEntry, b: IcoEntry) => number {
  return (a, b) => {
    const aSize = Math.max(a.width, a.height);
    const bSize = Math.max(b.width, b.height);

    const aExact = aSize === preferredSize ? 0 : 1;
    const bExact = bSize === preferredSize ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;

    const aDistance = Math.abs(aSize - preferredSize);
    const bDistance = Math.abs(bSize - preferredSize);
    if (aDistance !== bDistance) return aDistance - bDistance;

    const aSmaller = aSize < preferredSize ? 1 : 0;
    const bSmaller = bSize < preferredSize ? 1 : 0;
    if (aSmaller !== bSmaller) return aSmaller - bSmaller;

    if (a.bitCount !== b.bitCount) return b.bitCount - a.bitCount;
    if (aSize !== bSize) return bSize - aSize;

    return a.index - b.index;
  };
}

function parseIcoBuffer(buffer: Buffer): IcoEntry[] {
  if (buffer.length < ICO_HEADER_SIZE) {
    throw new Error('Invalid ICO: header too short.');
  }

  const reserved = buffer.readUInt16LE(0);
  const type = buffer.readUInt16LE(2);
  const count = buffer.readUInt16LE(4);

  if (reserved !== 0 || type !== ICO_TYPE_ICON || count < 1) {
    throw new Error('Invalid ICO: invalid header.');
  }

  const tableSize = ICO_HEADER_SIZE + count * ICO_DIR_ENTRY_SIZE;
  if (buffer.length < tableSize) {
    throw new Error('Invalid ICO: directory table too short.');
  }

  const entries: IcoEntry[] = [];

  for (let i = 0; i < count; i++) {
    const offset = ICO_HEADER_SIZE + i * ICO_DIR_ENTRY_SIZE;
    const widthByte = buffer.readUInt8(offset);
    const heightByte = buffer.readUInt8(offset + 1);
    const bitCount = buffer.readUInt16LE(offset + 6);
    const bytesInRes = buffer.readUInt32LE(offset + 8);
    const imageOffset = buffer.readUInt32LE(offset + 12);

    if (bytesInRes < 1 || imageOffset + bytesInRes > buffer.length) {
      throw new Error('Invalid ICO: frame out of bounds.');
    }

    entries.push({
      index: i,
      width: decodeDimension(widthByte),
      height: decodeDimension(heightByte),
      bitCount,
      bytesInRes,
      imageOffset,
      directory: buffer.subarray(offset, offset + ICO_DIR_ENTRY_SIZE),
      data: buffer.subarray(imageOffset, imageOffset + bytesInRes),
    });
  }

  return entries;
}

function buildReorderedIcoBuffer(
  buffer: Buffer,
  preferredSize: number,
): Buffer {
  const entries = parseIcoBuffer(buffer);
  const ordered = [...entries].sort(compareByPreferredSize(preferredSize));
  const count = ordered.length;
  const tableSize = ICO_HEADER_SIZE + count * ICO_DIR_ENTRY_SIZE;
  const payloadSize = ordered.reduce(
    (acc, entry) => acc + entry.data.length,
    0,
  );
  const output = Buffer.alloc(tableSize + payloadSize);

  output.writeUInt16LE(0, 0);
  output.writeUInt16LE(ICO_TYPE_ICON, 2);
  output.writeUInt16LE(count, 4);

  let currentOffset = tableSize;
  for (let i = 0; i < count; i++) {
    const entry = ordered[i];
    const entryOffset = ICO_HEADER_SIZE + i * ICO_DIR_ENTRY_SIZE;

    entry.directory.copy(output, entryOffset, 0, 8);
    output.writeUInt32LE(entry.data.length, entryOffset + 8);
    output.writeUInt32LE(currentOffset, entryOffset + 12);
    entry.data.copy(output, currentOffset);
    currentOffset += entry.data.length;
  }

  return output;
}

export async function writeIcoWithPreferredSize(
  sourcePath: string,
  outputPath: string,
  preferredSize: number,
): Promise<boolean> {
  try {
    const sourceBuffer = await fsExtra.readFile(sourcePath);
    const reordered = buildReorderedIcoBuffer(sourceBuffer, preferredSize);
    await fsExtra.ensureDir(path.dirname(outputPath));
    await fsExtra.outputFile(outputPath, reordered);
    return true;
  } catch {
    return false;
  }
}

/**
 * PNG signature `\x89PNG`. ICO frames may carry either a BMP DIB or an
 * embedded PNG payload (PNG-in-ICO, supported since Windows Vista).
 */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

function frameLooksLikePng(entry: IcoEntry): boolean {
  return (
    entry.data.length >= PNG_SIGNATURE.length &&
    entry.data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  );
}

function frameDepth(entry: IcoEntry): number {
  // Some encoders leave the directory depth unset. Read it from the frame.
  const { data, bitCount } = entry;
  if (bitCount) return bitCount;
  if (frameLooksLikePng(entry) && data.length >= 26) {
    // PNG IHDR stores bits per sample and color type, not bits per pixel.
    const channels = [1, 0, 3, 1, 2, 0, 4][data[25]] ?? 0;
    return data[24] * channels;
  }
  return data.length >= 40 && data.readUInt32LE(0) === 40
    ? data.readUInt16LE(14)
    : 0;
}

function largestFrame(entries: IcoEntry[]): IcoEntry {
  return entries.reduce((largest, entry) => {
    const size = Math.max(entry.width, entry.height);
    const largestSize = Math.max(largest.width, largest.height);
    return size > largestSize ||
      (size === largestSize && frameDepth(entry) > frameDepth(largest))
      ? entry
      : largest;
  });
}

async function dibFrameToPng({
  data,
  width,
  height,
}: IcoEntry): Promise<Buffer> {
  if (
    data.length < 40 ||
    data.readUInt32LE(0) !== 40 ||
    data.readInt32LE(4) !== width ||
    data.readInt32LE(8) !== height * 2 ||
    data.readUInt16LE(12) !== 1 ||
    data.readUInt32LE(16) !== 0
  ) {
    throw new Error('Invalid or unsupported ICO bitmap header.');
  }

  const depth = data.readUInt16LE(14);
  if (![1, 4, 8, 24, 32].includes(depth)) {
    throw new Error('Unsupported ICO bitmap depth.');
  }
  const indexed = depth <= 8;
  const colorsUsed = data.readUInt32LE(32);
  const paletteSize = indexed ? colorsUsed || 2 ** depth : 0;
  if (indexed ? paletteSize > 2 ** depth : colorsUsed !== 0) {
    throw new Error('Invalid or unsupported ICO bitmap palette.');
  }
  const stride = Math.ceil((width * depth) / 32) * 4;
  const maskStride = Math.ceil(width / 32) * 4;
  const pixelStart = 40 + paletteSize * 4;
  const maskStart = pixelStart + stride * height;
  const hasMask = data.length >= maskStart + maskStride * height;
  if (!hasMask && (depth !== 32 || data.length !== maskStart)) {
    throw new Error('Truncated ICO bitmap.');
  }

  // Legacy 32-bit frames store zero alpha and use the AND mask instead.
  const hasAlpha =
    depth === 32 &&
    data
      .subarray(pixelStart, maskStart)
      .some((value, i) => i % 4 === 3 && value !== 0);
  if (!hasMask && !hasAlpha) {
    throw new Error('ICO bitmap is missing transparency data.');
  }

  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = height - 1 - y;
    for (let x = 0; x < width; x++) {
      const bit = x * depth;
      const pixel = pixelStart + row * stride + (bit >> 3);
      const mask = data[maskStart + row * maskStride + (x >> 3)];
      const dest = (y * width + x) * 4;
      let color = pixel;
      if (indexed) {
        const index =
          (data[pixel] >> (8 - depth - (bit % 8))) & (2 ** depth - 1);
        if (index >= paletteSize)
          throw new Error('Invalid ICO bitmap palette index.');
        color = 40 + index * 4;
      }
      rgba[dest] = data[color + 2];
      rgba[dest + 1] = data[color + 1];
      rgba[dest + 2] = data[color];
      rgba[dest + 3] = hasAlpha
        ? data[pixel + 3]
        : mask & (0x80 >> (x % 8))
          ? 0
          : 255;
    }
  }
  const sharp = await loadSharp();
  return sharp(rgba, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
}

export async function assertVisibleIco(input: Buffer | string): Promise<void> {
  const sharp = await loadSharp();
  const alpha = await sharp(input)
    .ensureAlpha()
    .extractChannel('alpha')
    .raw()
    .toBuffer();
  // Alpha 0–3 changes an 8-bit channel by at most three levels, even
  // at full contrast. Check the peak so thin strokes still count.
  if (!alpha.some((value) => value >= 4)) {
    throw new Error('ICO frame is fully transparent or nearly invisible.');
  }
}

export async function readIcoAsPng(inputPath: string): Promise<Buffer | null> {
  const buffer = await fsExtra.readFile(inputPath);
  if (buffer.length < 4 || buffer.readUInt32LE(0) !== 0x00010000) {
    return null;
  }

  const entries = parseIcoBuffer(buffer);
  const entry = largestFrame(entries);
  if (
    entry.imageOffset <
    ICO_HEADER_SIZE + entries.length * ICO_DIR_ENTRY_SIZE
  ) {
    throw new Error('Invalid ICO: frame overlaps the directory.');
  }
  const png = frameLooksLikePng(entry)
    ? entry.data
    : await dibFrameToPng(entry);
  await assertVisibleIco(png);
  return png;
}

async function decodeFrameToPng(entry: IcoEntry): Promise<Buffer | null> {
  if (frameLooksLikePng(entry)) {
    return Buffer.from(entry.data);
  }
  // BMP DIB frames need to go through sharp's ico-to-PNG path, which only
  // works on the full ICO container. Fall back to letting the caller use a
  // sharp pipeline against the original ICO for the missing source.
  return null;
}

async function pickLargestFrameAsPng(
  buffer: Buffer,
  entries: IcoEntry[],
): Promise<Buffer | null> {
  const largest = [...entries].sort(
    (a, b) => Math.max(b.width, b.height) - Math.max(a.width, a.height),
  )[0];
  if (largest) {
    const decoded = await decodeFrameToPng(largest);
    if (decoded) {
      return decoded;
    }
  }

  // Fallback: let sharp render directly from the ICO buffer. sharp picks the
  // largest embedded frame on its own.
  try {
    const sharp = await loadSharp();
    return await sharp(buffer).png().toBuffer();
  } catch {
    return null;
  }
}

/**
 * Ensures the produced ICO carries every Windows standard size so the OS
 * never has to downsample a 256x256 frame to 16x16 for the tray.
 * Falls back to `writeIcoWithPreferredSize` if rendering fails.
 *
 * Issue #1190.
 */
export async function ensureMultiResolutionIco(
  sourcePath: string,
  outputPath: string,
  preferredSize: number = 256,
  desiredSizes: readonly number[] = WIN_STANDARD_ICO_SIZES,
): Promise<boolean> {
  try {
    const sourceBuffer = await fsExtra.readFile(sourcePath);
    const entries = parseIcoBuffer(sourceBuffer);

    const sourcePng = await pickLargestFrameAsPng(sourceBuffer, entries);
    if (!sourcePng) {
      return await writeIcoWithPreferredSize(
        sourcePath,
        outputPath,
        preferredSize,
      );
    }

    const sharp = await loadSharp();
    const frames = await Promise.all(
      desiredSizes.map(async (size) => {
        // Reuse an existing exact-size PNG frame when possible to keep any
        // hand-tuned small icon (e.g. a 16x16 with deliberate pixel hinting).
        const exact = entries.find(
          (entry) => entry.width === size && entry.height === size,
        );
        if (exact && frameLooksLikePng(exact)) {
          return { size, png: Buffer.from(exact.data) };
        }
        const png = await sharp(sourcePng)
          .resize(size, size, {
            fit: 'contain',
            background: { r: 0, g: 0, b: 0, alpha: 0 },
          })
          .ensureAlpha()
          .png()
          .toBuffer();
        return { size, png };
      }),
    );

    // Order frames so the preferred size lands first (Windows shell uses the
    // first-listed frame as a quality hint when choosing which to display).
    frames.sort((a, b) => {
      const aExact = a.size === preferredSize ? 0 : 1;
      const bExact = b.size === preferredSize ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      return b.size - a.size;
    });

    const icoBuffer = buildIcoFromPngBuffers(frames);
    await fsExtra.ensureDir(path.dirname(outputPath));
    await fsExtra.outputFile(outputPath, icoBuffer);
    return true;
  } catch {
    return await writeIcoWithPreferredSize(
      sourcePath,
      outputPath,
      preferredSize,
    );
  }
}

/**
 * Builds an ICO file from an array of PNG buffers using the PNG-in-ICO format
 * (supported since Windows Vista). This preserves alpha transparency.
 */
export function buildIcoFromPngBuffers(
  frames: Array<{ size: number; png: Buffer }>,
): Buffer {
  const count = frames.length;
  const headerSize = ICO_HEADER_SIZE + count * ICO_DIR_ENTRY_SIZE;
  const totalPayload = frames.reduce((acc, f) => acc + f.png.length, 0);
  const output = Buffer.alloc(headerSize + totalPayload);

  output.writeUInt16LE(0, 0);
  output.writeUInt16LE(ICO_TYPE_ICON, 2);
  output.writeUInt16LE(count, 4);

  let currentOffset = headerSize;
  for (let i = 0; i < count; i++) {
    const { size, png } = frames[i];
    const entryOffset = ICO_HEADER_SIZE + i * ICO_DIR_ENTRY_SIZE;
    const sizeByte = size >= 256 ? 0 : size;

    output.writeUInt8(sizeByte, entryOffset);
    output.writeUInt8(sizeByte, entryOffset + 1);
    output.writeUInt8(0, entryOffset + 2);
    output.writeUInt8(0, entryOffset + 3);
    output.writeUInt16LE(1, entryOffset + 4);
    output.writeUInt16LE(32, entryOffset + 6);
    output.writeUInt32LE(png.length, entryOffset + 8);
    output.writeUInt32LE(currentOffset, entryOffset + 12);

    png.copy(output, currentOffset);
    currentOffset += png.length;
  }

  return output;
}
