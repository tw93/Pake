import { describe, expect, it } from 'vitest';
import { validateProxyUrlInput } from '@/utils/validate';

describe('validateProxyUrlInput', () => {
  it.each([
    '',
    'http://127.0.0.1:7890',
    'https://proxy.example.com:8443',
    'socks5://127.0.0.1:7891',
    'http://[::1]:7890',
  ])('accepts "%s"', (value) => {
    expect(validateProxyUrlInput(value)).toBe(value);
  });

  it.each([
    ['an IP address without a scheme', '127.0.0.1:7890'],
    ['a hostname read as a scheme', 'localhost:7890'],
    ['an unsupported scheme', 'ftp://127.0.0.1:21'],
    ['a missing host', 'socks5://'],
    ['an out-of-range port', 'http://127.0.0.1:99999'],
  ])('rejects %s', (_reason, value) => {
    expect(() => validateProxyUrlInput(value)).toThrow(
      expect.objectContaining({ code: 'INVALID_INPUT' }),
    );
  });
});
