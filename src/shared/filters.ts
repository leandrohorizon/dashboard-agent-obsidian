import { NO_ORIGIN_LABEL } from './cardMeta';
import type { BoardCard } from './types';

export const FILTER_FIELDS = ['project', 'feature', 'workType', 'owner', 'origin'] as const;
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
  workType: 'Tipo',
  owner: 'Owner',
  origin: 'Origem',
};

export interface FilterRule {
  field: FilterField;
  operator: FilterOperator;
  values: string[];
}

export type FilterRules = Record<FilterField, FilterRule>;

export function emptyFilterRules(): FilterRules {
  return {
    project: { field: 'project', operator: 'contains', values: [] },
    feature: { field: 'feature', operator: 'contains', values: [] },
    workType: { field: 'workType', operator: 'contains', values: [] },
    owner: { field: 'owner', operator: 'contains', values: [] },
    origin: { field: 'origin', operator: 'contains', values: [] },
  };
}

export function operatorNeedsValues(operator: FilterOperator): boolean {
  return operator === 'contains' || operator === 'notContains';
}

export function isRuleActive(rule: FilterRule): boolean {
  return !operatorNeedsValues(rule.operator) || rule.values.length > 0;
}

const CARD_FIELD_READERS: Record<FilterField, (card: BoardCard) => string | null> = {
  project: (card) => card.repo,
  feature: (card) => card.feature,
  workType: (card) => card.workType,
  owner: (card) => card.owner,
  origin: (card) => card.origin,
};

export function cardFieldValues(card: BoardCard, field: FilterField): string[] {
  const value = CARD_FIELD_READERS[field](card);
  return value ? [value] : [];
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

export function availableFieldValues(
  cards: BoardCard[],
  rules: FilterRules,
  field: FilterField,
  fixedValues: readonly string[] = [],
): string[] {
  const otherRules = { ...rules, [field]: emptyFilterRules()[field] };
  const fromCards = applyFilterRules(cards, otherRules).flatMap((card) => cardFieldValues(card, field));
  const fixed = hasActiveRules(otherRules) ? [] : fixedValues;
  const available = uniqueSorted([...fixed, ...fromCards]);
  const selectedElsewhere = rules[field].values.filter((value) => !available.includes(value));
  return [...available, ...selectedElsewhere];
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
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

export function parseFilterRules(raw: unknown): FilterRules {
  const rules = emptyFilterRules();
  if (typeof raw !== 'object' || raw === null) return rules;
  for (const field of FILTER_FIELDS) {
    const candidate = (raw as Record<string, unknown>)[field];
    if (typeof candidate === 'string') {
      rules[field] = legacyRule(field, candidate);
      continue;
    }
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

export const LEGACY_NO_VALUE = '__none__';

export function legacyRule(field: FilterField, value: string): FilterRule {
  const text = value.trim();
  if (text === '') return { field, operator: 'contains', values: [] };
  if (text === LEGACY_NO_VALUE) return { field, operator: 'isEmpty', values: [] };
  return { field, operator: 'contains', values: [text] };
}

export function ruleSummary(rule: FilterRule, labelFor: (value: string) => string = (value) => value): string {
  const name = FIELD_LABELS[rule.field];
  if (!isRuleActive(rule)) return name;
  if (rule.operator === 'isEmpty') return rule.field === 'origin' ? `${name}: ${NO_ORIGIN_LABEL}` : `${name}: está vazio`;
  if (rule.operator === 'isNotEmpty') return `${name}: não está vazio`;
  const chosen = rule.values.length === 1 ? labelFor(rule.values[0]) : `${rule.values.length} selecionados`;
  return rule.operator === 'notContains' ? `${name}: exceto ${chosen}` : `${name}: ${chosen}`;
}

export interface FilterOption {
  value: string;
  label: string;
}

export function searchOptions(options: readonly FilterOption[], query: string): FilterOption[] {
  const needle = foldText(query.trim());
  if (needle === '') return [...options];
  return options.filter((option) => foldText(option.label).includes(needle) || foldText(option.value).includes(needle));
}

function foldText(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function statesSummary(existingCount: number, selectedCount: number): string {
  if (selectedCount >= existingCount) return 'Estados: todos';
  if (selectedCount === 0) return 'Estados: nenhum';
  return `Estados: ${selectedCount} de ${existingCount}`;
}

export type EmptyResultKind = 'no-states' | 'no-match' | null;

export function emptyResultKind(selectedStateCount: number, visibleCardCount: number): EmptyResultKind {
  if (selectedStateCount === 0) return 'no-states';
  return visibleCardCount === 0 ? 'no-match' : null;
}

export const EMPTY_RESULT_MESSAGES: Record<Exclude<EmptyResultKind, null>, string> = {
  'no-states': 'nenhum estado selecionado — abra "Estados" e marque um ou use "todos"',
  'no-match': 'nenhum card encontrado com esses filtros',
};

export function shownStates<State extends string>(existing: readonly State[], selected: ReadonlySet<State>): State[] {
  return existing.filter((state) => selected.has(state));
}
