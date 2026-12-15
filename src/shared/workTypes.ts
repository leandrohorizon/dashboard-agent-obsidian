import { WORK_TYPES, type WorkType } from './cardTemplate';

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
