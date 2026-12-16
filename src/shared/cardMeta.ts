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

export const ORIGIN_VALUES = ['user', 'ai'] as const;
export type Origin = (typeof ORIGIN_VALUES)[number];

export const ORIGIN_LABELS: Record<Origin, string> = {
  user: 'Pessoa',
  ai: 'IA',
};

export const NO_ORIGIN_LABEL = 'sem origem';

export interface OriginInfo {
  value: string | null;
  invalid: boolean;
}

/** Vazio é origem desconhecida (cards antigos); valor fora de user|ai é inválido. */
export function normalizeOrigin(raw: unknown): OriginInfo {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '') return { value: null, invalid: false };
  return { value: text, invalid: !(ORIGIN_VALUES as readonly string[]).includes(text) };
}

export function originLabel(value: string | null): string {
  if (value === null) return NO_ORIGIN_LABEL;
  return (ORIGIN_VALUES as readonly string[]).includes(value) ? ORIGIN_LABELS[value as Origin] : value;
}

/** Só a ideia da IA e o valor inválido (aviso) ganham selo; pessoa e vazio ficam sem selo. */
export function showsOriginBadge(origin: string | null, invalid: boolean): boolean {
  return invalid || origin === 'ai';
}

function nonEmptyText(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim();
  return text === '' ? null : text;
}
