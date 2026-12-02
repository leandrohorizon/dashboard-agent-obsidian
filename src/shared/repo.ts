const URL_PREFIXES = ['git+', 'ssh://', 'https://', 'http://', 'git://', 'git@'];

export function normalizeRepo(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;

  let url = String(raw).replace(/\s+/g, '');
  if (url === '') return null;

  url = removeSuffix(url, '.git').replace(/\/+$/, '');
  for (const prefix of URL_PREFIXES) url = removePrefix(url, prefix);
  const at = url.indexOf('@');
  if (at !== -1) url = url.slice(at + 1);
  url = url.replace(':', '/');

  if (slashCount(url) < 2) return null;
  return url.toLowerCase();
}

export function repoLeaf(raw: string | null): string | null {
  if (raw === null) return null;

  const leaf = raw.split('/').pop()?.trim() ?? '';
  return leaf === '' ? null : leaf;
}

export function isSentinelRepo(raw: string): boolean {
  if (raw.trim() === '') return false;
  return normalizeRepo(raw) === null;
}

function removePrefix(text: string, prefix: string): string {
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

function removeSuffix(text: string, suffix: string): string {
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : text;
}

function slashCount(text: string): number {
  return text.split('/').length - 1;
}
