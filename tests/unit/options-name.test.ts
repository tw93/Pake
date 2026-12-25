import { describe, expect, it } from 'vitest';
import {
  isValidName,
  resolveLocalAppName,
  resolveNamePair,
} from '@/options/index';

describe('option name validation', () => {
  it('allows dots inside macOS and Windows app names', () => {
    expect(isValidName('Vectorizer.AI', 'darwin')).toBe(true);
    expect(isValidName('Vectorizer.AI', 'win32')).toBe(true);
  });

  it('rejects leading dots, dashes, and spaces on macOS and Windows', () => {
    expect(isValidName('.hidden', 'darwin')).toBe(false);
    expect(isValidName('-hidden', 'win32')).toBe(false);
    expect(isValidName(' Hidden', 'darwin')).toBe(false);
  });

  it('keeps Linux package names stricter than desktop app names', () => {
    expect(isValidName('vectorizer.ai', 'linux')).toBe(false);
    expect(isValidName('vectorizer-ai', 'linux')).toBe(true);
  });
});

describe('names outside ASCII and Chinese', () => {
  it('accepts every script on macOS', () => {
    for (const name of ['Café', 'Über', 'ゲーム', '메모', 'Почта']) {
      expect(isValidName(name, 'darwin')).toBe(true);
    }
    expect(isValidName('a/b', 'darwin')).toBe(false);
    expect(isValidName('"quoted"', 'darwin')).toBe(false);
  });

  it('accepts on Windows what the installer code page can hold', () => {
    expect(isValidName('Café', 'win32')).toBe(true);
    expect(isValidName('微信读书', 'win32')).toBe(true);
    expect(isValidName('ゲーム', 'win32')).toBe(false);
  });

  it('keeps a local file its own name', () => {
    expect(resolveLocalAppName('/tmp/Cafe\u0301.html', 'darwin')).toBe('Café');
    expect(resolveLocalAppName('/tmp/ゲーム.html', 'linux')).toBe('ゲーム');
    expect(isValidName('ゲーム', 'linux')).toBe(true);
  });
});

describe('local app name resolution', () => {
  it('preserves dots in local file names on macOS and Windows', () => {
    expect(resolveLocalAppName('/tmp/Vectorizer.AI.html', 'darwin')).toBe(
      'Vectorizer.AI',
    );
    expect(resolveLocalAppName('/tmp/Vectorizer.AI.html', 'win32')).toBe(
      'Vectorizer.AI',
    );
  });

  it('normalizes leading dots from local file names', () => {
    expect(resolveLocalAppName('/tmp/.hidden.html', 'darwin')).toBe('hidden');
  });

  it('normalizes dotted local names for Linux package names', () => {
    expect(resolveLocalAppName('/tmp/Vectorizer.AI.html', 'linux')).toBe(
      'vectorizer-ai',
    );
  });
});

describe('resolveNamePair', () => {
  it('preserves displayName while normalizing Linux package name', () => {
    expect(resolveNamePair('Example App', 'linux')).toEqual({
      name: 'example-app',
      displayName: 'Example App',
    });
  });

  it('drops displayName when normalization leaves no package name', () => {
    expect(resolveNamePair('!!!', 'linux')).toEqual({
      name: '',
      displayName: undefined,
    });
  });
});
