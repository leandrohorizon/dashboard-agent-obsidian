import { WORK_TYPES, type WorkType } from './cardTemplate';
import { DEFAULT_WORK_TYPE } from './cardMeta';

export const WORK_TYPE_COLORS: Record<WorkType, string> = {
  implementation: 'cyan',
  report: 'orange',
  investigation: 'purple',
  experiment: 'pink',
  epic: 'blue',
};

export function isWorkType(value: string): value is WorkType {
  return (WORK_TYPES as readonly string[]).includes(value);
}

export function parseWorkType(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  return text === '' ? null : text;
}

export function workTypeBadgeClass(value: string): string {
  return isWorkType(value) ? `aob-badge is-work-type is-type-${value}` : 'aob-badge is-work-type';
}

/** O tipo padrão (implementation) não ganha badge: só os demais e os inválidos se destacam. */
export function showsWorkTypeBadge(workType: string, invalid: boolean): boolean {
  return invalid || workType !== DEFAULT_WORK_TYPE;
}
