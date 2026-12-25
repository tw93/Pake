import path from 'path';
import fsExtra from 'fs-extra';
import logger from '@/options/logger';

import { handleIcon } from './icon';
import { getDomain, safeDomainsToRegex } from '@/utils/url';
import {
  promptText,
  capitalizeFirstLetter,
  resolveIdentifier,
} from '@/utils/info';
import { generateLinuxPackageName } from '@/utils/name';
import { PakeError } from '@/utils/error';
import { isInteractive } from '@/utils/output';
import { PakeAppOptions, PakeCliOptions } from '@/types';

function resolveAppName(name: string, platform: NodeJS.Platform): string {
  const domain = getDomain(name) || 'pake';
  return platform !== 'linux' ? capitalizeFirstLetter(domain) : domain;
}

// The Windows installer is written in one code page, 1252 by default, which
// holds western accents and no kana or hangul; Chinese was accepted already.
const DESKTOP_NAME_REJECTS = {
  win32:
    /[^a-zA-Z0-9\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff\u4e00-\u9fff .-]/gu,
  other: /[^\p{L}\p{M}\p{N} .-]/gu,
};

export function resolveLocalAppName(
  filePath: string,
  platform: NodeJS.Platform,
): string {
  const baseName = path.parse(filePath).name || 'pake-app';
  if (platform === 'linux') {
    return generateLinuxPackageName(baseName) || 'pake-app';
  }
  const normalized = baseName
    .normalize('NFC')
    .replace(DESKTOP_NAME_REJECTS[platform === 'win32' ? 'win32' : 'other'], '')
    .replace(/^[ .-]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return normalized || 'pake-app';
}

export function isValidName(name: string, platform: NodeJS.Platform): boolean {
  const reg =
    platform === 'linux'
      ? /^[\p{Ll}\p{Lo}\p{Lm}\p{N}][\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}-]*$/u
      : /^[^ .-]/u;
  if (!name || !reg.test(name)) return false;
  if (platform === 'linux') return true;
  const rejects =
    DESKTOP_NAME_REJECTS[platform === 'win32' ? 'win32' : 'other'];
  return name.search(rejects) === -1;
}

export function resolveNamePair(
  rawName: string | undefined,
  platform: NodeJS.Platform,
): { name: string | undefined; displayName: string | undefined } {
  // macOS types an accent as a letter and a mark; the app is named by the letter.
  const normalized = rawName?.normalize('NFC');
  const rawDisplayName = normalized?.trim() || undefined;
  const name =
    normalized && platform === 'linux'
      ? generateLinuxPackageName(normalized)
      : normalized;
  return {
    name,
    displayName: name ? rawDisplayName : undefined,
  };
}

export default async function handleOptions(
  options: PakeCliOptions,
  url: string,
): Promise<PakeAppOptions> {
  const { platform } = process;
  const isActions = process.env.GITHUB_ACTIONS;
  let name = options.name;

  const pathExists = await fsExtra.pathExists(url);
  if (!options.name) {
    const defaultName = pathExists
      ? resolveLocalAppName(url, platform)
      : resolveAppName(url, platform);
    if (isInteractive()) {
      const promptMessage = 'Enter your application name';
      const namePrompt = await promptText(promptMessage, defaultName);
      name = namePrompt?.trim() || defaultName;
    } else {
      name = defaultName;
    }
  }

  let { name: normalizedName, displayName } = resolveNamePair(name, platform);
  name = normalizedName;

  if (name && !isValidName(name, platform)) {
    const LINUX_NAME_ERROR = `✕ Name should only include lowercase letters, numbers, and dashes (not leading dashes). Examples: com-123-xxx, 123pan, pan123, weread, we-read, 123.`;
    const DEFAULT_NAME_ERROR = `✕ Name should only include letters, numbers, dots, dashes, and spaces (not leading dots, dashes, and spaces). Examples: 123pan, 123Pan, Pan123, weread, WeRead, WERead, we-read, We Read, Vectorizer.AI, 123.`;
    const errorMsg =
      platform === 'linux' ? LINUX_NAME_ERROR : DEFAULT_NAME_ERROR;
    if (isActions) {
      logger.error(errorMsg);
      name = resolveAppName(url, platform);
      displayName = name;
      logger.warn(`✼ Inside github actions, use the default name: ${name}`);
    } else {
      throw new PakeError(errorMsg);
    }
  }

  const resolvedName = name || 'pake-app';

  const appOptions: PakeAppOptions = {
    ...options,
    name: resolvedName,
    displayName,
    identifier: resolveIdentifier(url, options.name, options.identifier),
  };

  // --safe-domain is sugar over --internal-url-regex; an explicit regex wins.
  if (!options.internalUrlRegex && options.safeDomain) {
    appOptions.internalUrlRegex = safeDomainsToRegex(options.safeDomain);
  }

  // --no-bundle is Linux-only; keep normal packaging on other platforms.
  if (appOptions.bundle === false && platform !== 'linux') {
    logger.warn('✼ --no-bundle is only supported on Linux; ignoring it.');
    appOptions.bundle = true;
  }

  const iconPath = await handleIcon(appOptions, url);
  appOptions.icon = iconPath || '';

  return appOptions;
}
