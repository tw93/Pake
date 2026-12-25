export function generateSafeFilename(name: string): string {
  return name
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/\.+$/g, '')
    .slice(0, 255);
}

export function getSafeAppName(name: string): string {
  return generateSafeFilename(name).toLowerCase();
}

export function generateLinuxPackageName(name: string): string {
  const dashed = (rejects: RegExp) =>
    name
      .toLowerCase()
      .replace(rejects, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-+/g, '-');

  // Letters of other scripts are kept only when nothing else would be left:
  // the package name is the app's identity, so names that already had one keep it.
  return dashed(/[^a-z0-9\u4e00-\u9fff]+/g) || dashed(/[^\p{L}\p{M}\p{N}]+/gu);
}

export function generateIdentifierSafeName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9\u4e00-\u9fff]/g, '').toLowerCase();

  if (cleaned === '') {
    const fallback = Array.from(name)
      .map((char) => {
        const code = char.charCodeAt(0);
        if (
          (code >= 48 && code <= 57) ||
          (code >= 65 && code <= 90) ||
          (code >= 97 && code <= 122)
        ) {
          return char.toLowerCase();
        }
        return code.toString(16);
      })
      .join('')
      .slice(0, 50);

    return fallback || 'pake-app';
  }

  return cleaned;
}
