import type { BoardCard } from './types';

export const FILTER_FIELDS = ['project', 'feature'] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

export const FILTER_OPERATORS = ['contains', 'notContains', 'isEmpty', 'isNotEmpty'] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

export const OPERATOR_LABELS: Record<FilterOperator, string> = {
  contains: 'Contém',
  notContains: 'Não contém',
  isEmpty: 'Está vazio',
  isNotEmpty: 'Não está vazio',
};

export const FIELD_LABELS: Record<FilterField, string> = {
  project: 'Projeto',
  feature: 'Feature',
};

export interface FilterRule {
  field: FilterField;
  operator: FilterOperator;
  values: string[];
}

export type FilterRules = Record<FilterField, FilterRule>;

export const TAG_COLOR_COUNT = 8;

export function emptyFilterRules(): FilterRules {
  return {
    project: { field: 'project', operator: 'contains', values: [] },
    feature: { field: 'feature', operator: 'contains', values: [] },
  };
}

export function operatorNeedsValues(operator: FilterOperator): boolean {
  return operator === 'contains' || operator === 'notContains';
}

export function isRuleActive(rule: FilterRule): boolean {
  return !operatorNeedsValues(rule.operator) || rule.values.length > 0;
}

export function cardFieldValues(card: BoardCard, field: FilterField): string[] {
  const value = field === 'project' ? card.repo : card.feature;
  return value === null ? [] : [value];
}

export function matchesRule(card: BoardCard, rule: FilterRule): boolean {
  if (!isRuleActive(rule)) return true;
  const present = cardFieldValues(card, rule.field);
  const hasSelected = present.some((value) => rule.values.includes(value));
  if (rule.operator === 'contains') return hasSelected;
  if (rule.operator === 'notContains') return !hasSelected;
  if (rule.operator === 'isEmpty') return present.length === 0;
  return present.length > 0;
}

export function applyFilterRules(cards: BoardCard[], rules: FilterRules): BoardCard[] {
  return FILTER_FIELDS.reduce((remaining, field) => {
    const rule = rules[field];
    return remaining.filter((card) => matchesRule(card, rule));
  }, cards);
}

export function toggleRuleValue(rule: FilterRule, value: string): FilterRule {
  const values = rule.values.includes(value)
    ? rule.values.filter((entry) => entry !== value)
    : [...rule.values, value];
  return { ...rule, values };
}

export function setRuleOperator(rule: FilterRule, operator: FilterOperator): FilterRule {
  return { ...rule, operator };
}

export function hasActiveRules(rules: FilterRules): boolean {
  return FILTER_FIELDS.some((field) => isRuleActive(rules[field]));
}

export function tagColorIndex(value: string): number {
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
  return hash % TAG_COLOR_COUNT;
}

export function parseFilterRules(raw: unknown): FilterRules {
  const rules = emptyFilterRules();
  if (typeof raw !== 'object' || raw === null) return rules;
  for (const field of FILTER_FIELDS) {
    const candidate = (raw as Record<string, unknown>)[field];
    if (typeof candidate !== 'object' || candidate === null) continue;
    const { operator, values } = candidate as Record<string, unknown>;
    const validOperator = (FILTER_OPERATORS as readonly unknown[]).includes(operator);
    rules[field] = {
      field,
      operator: validOperator ? (operator as FilterOperator) : 'contains',
      values: Array.isArray(values)
        ? [...new Set(values.filter((value): value is string => typeof value === 'string'))]
        : [],
    };
  }
  return rules;
}

export type EmptyResultKind = 'no-states' | 'no-match' | null;

export function emptyResultKind(selectedStateCount: number, visibleCardCount: number): EmptyResultKind {
  if (selectedStateCount === 0) return 'no-states';
  return visibleCardCount === 0 ? 'no-match' : null;
}

export const EMPTY_RESULT_MESSAGES: Record<Exclude<EmptyResultKind, null>, string> = {
  'no-states': 'nenhum estado selecionado — use "todos" ou clique em um estado',
  'no-match': 'nenhum card encontrado com esses filtros',
};

export function shownStates<State extends string>(existing: readonly State[], selected: ReadonlySet<State>): State[] {
  return existing.filter((state) => selected.has(state));
}
