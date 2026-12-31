import { isIPv4 } from 'node:net';
import { domainToASCII } from 'node:url';
import * as psl from 'psl';

// Extracts the domain from a given URL.
export function getDomain(inputUrl: string): string | null {
  try {
    const url = new URL(inputUrl);
    // PSL reads 192.168.1.10 as the domain "1.10", which named the app "1".
    if (isIPv4(url.hostname)) return null;
    // Use PSL to parse domain names.
    const parsed = psl.parse(url.hostname);

    // If domain is available, split it and return the SLD.
    if ('domain' in parsed && parsed.domain) {
      return parsed.domain.split('.')[0];
    } else {
      return null;
    }
  } catch (error) {
    return null;
  }
}

// Appends 'https://' protocol to the URL if not present.
export function appendProtocol(inputUrl: string): string {
  // URL accepts a bare host:port as an opaque scheme. Recognize dotted
  // hosts and localhost without reinterpreting other schemes like tel:.
  if (
    /^(?:localhost|[a-z0-9-]+(?:\.[a-z0-9-]+)+\.?):\d+(?:[/?#]|$)/i.test(
      inputUrl,
    )
  ) {
    return `https://${inputUrl}`;
  }
  try {
    new URL(inputUrl);
    return inputUrl;
  } catch {
    return `https://${inputUrl}`;
  }
}

// Normalizes the URL by ensuring it has a protocol and is valid.
export function normalizeUrl(urlToNormalize: string): string {
  const urlWithProtocol = appendProtocol(urlToNormalize);
  try {
    new URL(urlWithProtocol);
    return urlWithProtocol;
  } catch (err) {
    throw new Error(
      `Your url "${urlWithProtocol}" is invalid: ${(err as Error).message}`,
    );
  }
}

// Compiles a comma-separated domain list into a regex source for
// internal_url_regex. Each domain is escaped and matched against the URL host
// and its subdomains so path or query text cannot accidentally opt a link in.
// Returns '' for empty input.
export function safeDomainsToRegex(domains: string): string {
  const escaped = domains
    .split(',')
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean)
    .map((domain) => {
      // Match the ASCII host in URL.href. domainToASCII would discard a path.
      if (/\P{ASCII}/u.test(domain) && !/[\\/?#]/.test(domain)) {
        return domainToASCII(domain) || domain;
      }
      return domain;
    })
    .map((domain) => domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return escaped.length
    ? `^https?:\\/\\/(?:[^/?#@]+\\.)*(?:${escaped.join('|')})(?::\\d+)?(?:[/?#]|$)`
    : '';
}
