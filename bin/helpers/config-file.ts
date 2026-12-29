import fsExtra from 'fs-extra';
import { DEFAULT_PAKE_OPTIONS as DEFAULT } from '../defaults';
import { PakeError } from '../utils/error';
import { PakeCliOptions } from '../types';

/**
 * `--config <path>` support: a declarative JSON manifest whose fields mirror
 * the CLI options (camelCase), plus `url`. Precedence is CLI flag > config
 * file > default, resolved in bin/cli.ts via commander's option-value source.
 * The published schema lives in schema/pake.schema.json.
 */

export interface LoadedConfigFile {
  url?: string;
  options: Partial<PakeCliOptions>;
}

// Invocation concerns, not app manifest fields; pass these as CLI flags.
const REJECTED_KEYS = new Set(['config', 'json', 'version']);

// Optional CLI options that have no entry in DEFAULT_PAKE_OPTIONS.
const EXTRA_STRING_KEYS = new Set(['name', 'title', 'identifier']);

type ExpectedType = 'string' | 'number' | 'boolean' | 'string[]';

type NumberRange = { min: number; max?: number; integer?: boolean };

// Numeric fields share the CLI flag ranges (see cli-program.ts validators),
// so a config file cannot smuggle a value the same flag would reject.
// Like --zoom, zoom must be an integer: pake.json stores it as a Rust u32.
const NUMBER_RANGES: Record<string, NumberRange> = {
  width: { min: 0 },
  height: { min: 0 },
  minWidth: { min: 0 },
  minHeight: { min: 0 },
  zoom: { min: 50, max: 200, integer: true },
};

// Fields whose CLI flag restricts the value set (see the .choices() calls in
// cli-program.ts), so a config file cannot smuggle a value the same flag
// would reject. Without this, an unknown value falls through to the builder's
// own fallback and silently produces the default behavior.
const ENUM_VALUES: Record<string, readonly string[]> = {
  windowsToolchain: ['msvc', 'gnu'],
};

function expectedTypeFor(key: string): ExpectedType | null {
  if (key === 'inject') return 'string[]';
  if (key === 'hideOnClose') return 'boolean';
  if (EXTRA_STRING_KEYS.has(key)) return 'string';
  const defaultValue = (DEFAULT as unknown as Record<string, unknown>)[key];
  const type = typeof defaultValue;
  if (type === 'string' || type === 'number' || type === 'boolean') {
    return type;
  }
  return null;
}

function matchesType(value: unknown, type: ExpectedType): boolean {
  if (type === 'string[]') {
    return Array.isArray(value) && value.every((v) => typeof v === 'string');
  }
  return typeof value === type;
}

export interface LoadConfigOptions {
  selectName?: string;
}

const PAKE_PORTABLE_KEY_MAP: Record<string, string> = {
  name: 'name',
  width: 'width',
  height: 'height',
  hide_title_bar: 'hideTitleBar',
  dark_mode: 'darkMode',
  always_on_top: 'alwaysOnTop',
  hide_on_close: 'hideOnClose',
  enable_find: 'enableFind',
  multi_window: 'multiWindow',
  show_tray_icon: 'showSystemTray',
  incognito: 'incognito',
  new_window: 'newWindow',
  internal_url_regex: 'internalUrlRegex',
  user_agent: 'userAgent',
  activation_shortcut: 'activationShortcut',
  start_to_tray: 'startToTray',
};

const PAKE_PORTABLE_EXTRAS_MAP: Record<string, string> = {
  min_width: 'minWidth',
  min_height: 'minHeight',
  maximize: 'maximize',
  fullscreen: 'fullscreen',
  force_internal_navigation: 'forceInternalNavigation',
  zoom: 'zoom',
};

function isPortablePakeDocument(
  parsed: Record<string, unknown>,
): parsed is { format: number; apps: unknown[] } {
  return (
    parsed.format === 1 && Array.isArray(parsed.apps) && !('url' in parsed)
  );
}

function normalizePortablePakeEntry(
  parsed: { format: number; apps: unknown[] },
  selectName?: string,
): Record<string, unknown> {
  const entries = parsed.apps.filter(
    (item): item is Record<string, unknown> =>
      typeof item === 'object' && item !== null && !Array.isArray(item),
  );
  if (entries.length === 0) {
    throw new PakeError('Portable .pake file contains no apps.', {
      code: 'INVALID_INPUT',
      hint: 'Export at least one app from Pake Desktop.',
    });
  }
  let chosen: Record<string, unknown> | undefined;
  if (selectName) {
    chosen =
      entries.find((e) => e.name === selectName) ||
      entries.find(
        (e) =>
          typeof e.name === 'string' &&
          e.name.toLowerCase() === selectName.toLowerCase(),
      );
    if (!chosen) {
      const names = entries
        .map((e) => (typeof e.name === 'string' ? e.name : ''))
        .filter(Boolean)
        .slice(0, 10)
        .join(', ');
      throw new PakeError(
        `App "${selectName}" was not found in the .pake file.`,
        {
          code: 'INVALID_INPUT',
          hint: names
            ? `Available apps: ${names}.`
            : 'Check the app name inside the .pake file.',
        },
      );
    }
  } else if (entries.length === 1) {
    chosen = entries[0];
  } else {
    const names = entries
      .map((e) => (typeof e.name === 'string' ? e.name : ''))
      .filter(Boolean)
      .slice(0, 10)
      .join(', ');
    throw new PakeError(
      `This .pake file contains ${entries.length} apps; pass --name to pick one.`,
      {
        code: 'INVALID_INPUT',
        hint: names
          ? `Example: pake --config <file.pake> --name "${entries[0].name}" (available: ${names}).`
          : 'Pass --name "<app>" to select one entry.',
      },
    );
  }

  const mapped: Record<string, unknown> = {};
  if (typeof chosen.url === 'string') {
    mapped.url = chosen.url;
  }
  for (const [snake, camel] of Object.entries(PAKE_PORTABLE_KEY_MAP)) {
    const value = chosen[snake];
    if (value !== undefined && value !== '') {
      mapped[camel] = value;
    }
  }
  if (
    typeof chosen.window_extras === 'object' &&
    chosen.window_extras !== null &&
    !Array.isArray(chosen.window_extras)
  ) {
    for (const [snake, camel] of Object.entries(PAKE_PORTABLE_EXTRAS_MAP)) {
      const value = (chosen.window_extras as Record<string, unknown>)[snake];
      if (value !== undefined) {
        mapped[camel] = value;
      }
    }
  }
  return mapped;
}

export async function loadConfigFile(
  configPath: string,
  validKeys: Set<string>,
  loadOptions: LoadConfigOptions = {},
): Promise<LoadedConfigFile> {
  if (!(await fsExtra.pathExists(configPath))) {
    throw new PakeError(`Config file not found: ${configPath}`, {
      code: 'INVALID_INPUT',
      hint: 'Pass a path to a JSON file matching schema/pake.schema.json.',
    });
  }

  let parsed: unknown;
  try {
    // Windows editors and PowerShell may save UTF-8 with a byte order mark.
    const content = await fsExtra.readFile(configPath, 'utf8');
    parsed = JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new PakeError(`Config file is not valid JSON: ${detail}`, {
      code: 'INVALID_INPUT',
      hint: `Fix the JSON syntax in ${configPath}.`,
    });
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new PakeError('Config file must contain a JSON object.', {
      code: 'INVALID_INPUT',
      hint: 'See schema/pake.schema.json for the expected shape.',
    });
  }

  const source = isPortablePakeDocument(parsed as Record<string, unknown>)
    ? normalizePortablePakeEntry(
        parsed as { format: number; apps: unknown[] },
        loadOptions.selectName,
      )
    : (parsed as Record<string, unknown>);

  const result: LoadedConfigFile = { options: {} };

  for (const [key, value] of Object.entries(source)) {
    if (key === '$schema') continue;

    if (key === 'url') {
      if (typeof value !== 'string') {
        throw new PakeError('Config field "url" must be a string.', {
          code: 'INVALID_INPUT',
          hint: 'Use a web URL or a local file/directory path.',
        });
      }
      result.url = value;
      continue;
    }

    if (REJECTED_KEYS.has(key)) {
      throw new PakeError(
        `Config field "${key}" is not allowed in a config file.`,
        {
          code: 'INVALID_INPUT',
          hint: `Pass --${key} on the command line instead.`,
        },
      );
    }

    if (!validKeys.has(key)) {
      throw new PakeError(`Unknown config field "${key}".`, {
        code: 'INVALID_INPUT',
        hint: 'Field names are camelCase CLI option names; see schema/pake.schema.json.',
      });
    }

    const expected = expectedTypeFor(key);
    if (expected && !matchesType(value, expected)) {
      throw new PakeError(
        `Config field "${key}" must be of type ${expected}.`,
        {
          code: 'INVALID_INPUT',
          hint: 'See schema/pake.schema.json for field types.',
        },
      );
    }
    const allowed = ENUM_VALUES[key];
    if (allowed && !allowed.includes(value as string)) {
      throw new PakeError(
        `Config field "${key}" must be one of: ${allowed.join(', ')}.`,
        {
          code: 'INVALID_INPUT',
          hint: 'See schema/pake.schema.json for allowed values.',
        },
      );
    }

    if (typeof value === 'number') {
      const range = NUMBER_RANGES[key];
      const min = range?.min ?? 0;
      const max = range?.max;
      const integer = range?.integer === true;
      if (
        !Number.isFinite(value) ||
        (integer && !Number.isInteger(value)) ||
        value < min ||
        (max !== undefined && value > max)
      ) {
        const bounds = max !== undefined ? `${min}-${max}` : `>= ${min}`;
        const kind = integer ? 'an integer' : 'a finite number';
        throw new PakeError(
          `Config field "${key}" must be ${kind} (${bounds}).`,
          {
            code: 'INVALID_INPUT',
            hint: 'See schema/pake.schema.json for field ranges.',
          },
        );
      }
    }

    if (!expected && (typeof value === 'object' || value === null)) {
      throw new PakeError(
        `Config field "${key}" must be a string, number, or boolean.`,
        {
          code: 'INVALID_INPUT',
          hint: 'See schema/pake.schema.json for field types.',
        },
      );
    }

    (result.options as Record<string, unknown>)[key] = value;
  }

  return result;
}
