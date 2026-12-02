import { WORK_TYPES } from './cardTemplate';

export const DEFAULT_WORK_TYPE = 'implementation';

export interface WorkTypeInfo {
  value: string;
  invalid: boolean;
}

export function normalizeWorkType(raw: unknown): WorkTypeInfo {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '') return { value: DEFAULT_WORK_TYPE, invalid: false };
  return { value: text, invalid: !(WORK_TYPES as readonly string[]).includes(text) };
}

export function resolveOwner(owner: unknown, prAuthor: unknown): string | null {
  return nonEmptyText(owner) ?? nonEmptyText(prAuthor);
}

function nonEmptyText(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim();
  return text === '' ? null : text;
}
