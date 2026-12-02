import { normalizeProjectName } from './paths';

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

const PULL_REQUEST_PATH = /\/([^/]+)\/(?:-\/)?(?:pull|merge_requests)\/(\d+)(?:[/?#]|$)/;

export function pullRequestLabel(prUrl: string): string {
  const match = PULL_REQUEST_PATH.exec(prUrl.trim());
  return match === null ? 'PR' : `${match[1]}#${match[2]}`;
}

export function isSentinelRepo(raw: string): boolean {
  if (raw.trim() === '') return false;
  return normalizeRepo(raw) === null;
}

export function pickByRepo<T>(
  repo: string,
  items: T[],
  slugOf: (item: T) => string | null,
  nameOf: (item: T) => string,
): T | null {
  const byRepo = items.filter((item) => slugOf(item) === repo);
  if (byRepo.length <= 1) return byRepo[0] ?? null;

  const leaf = repoLeaf(repo);
  if (leaf === null) return null;
  const name = normalizeProjectName(leaf);
  const byName = byRepo.filter((item) => nameOf(item) === name);
  return byName.length === 1 ? byName[0] : null;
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
