import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { findLocalReference } from '@/helpers/merge';

let folder: string;

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pake-local-reference-'));
});

afterEach(() => {
  fs.rmSync(folder, { recursive: true, force: true });
});

function page(html: string): string {
  const file = path.join(folder, 'page.html');
  fs.writeFileSync(file, html);
  return file;
}

it('names a file beside the page that a single-file package leaves out', async () => {
  fs.mkdirSync(path.join(folder, 'css'));
  fs.writeFileSync(path.join(folder, 'css', 'site.css'), '');
  const file = page(
    '<link rel="stylesheet" href="https://a.example/x.css"><link rel="stylesheet" href="css/site.css?v=2">',
  );
  expect(await findLocalReference(file)).toBe('css/site.css');
});

it('finds a URL-encoded asset after removing the query and fragment', async () => {
  const asset = '主题 #1.css';
  fs.writeFileSync(path.join(folder, asset), '');
  const file = page(
    `<link rel="stylesheet" href="${encodeURIComponent(asset)}?v=2#theme">`,
  );
  expect(await findLocalReference(file)).toBe(asset);
});

it('still finds a file with a literal percent sign', async () => {
  fs.writeFileSync(path.join(folder, '100%.png'), '');
  const file = page('<img src="100%.png">');
  expect(await findLocalReference(file)).toBe('100%.png');
});

it('says nothing about a page that stands on its own', async () => {
  const file = page(
    '<a href="other.html">x</a><img src="data:image/png;base64,AA"><script src="//cdn.example/a.js"></script><img src="gone.png">',
  );
  fs.writeFileSync(path.join(folder, 'other.html'), '');
  expect(await findLocalReference(file)).toBeNull();
});
