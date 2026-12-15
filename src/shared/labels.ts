import type { CardState, DateField } from './types';
import type { Issue } from './validation';

export const STATE_LABELS: Record<CardState, string> = {
  '0.backlog': 'Backlog',
  '1.not_started': 'Não iniciado',
  '2.in_progress': 'Em andamento',
  '3.in_review': 'Em revisão',
  '4.done': 'Concluído',
  '5.archived': 'Arquivado',
};

export const DATE_FIELD_LABELS: Record<DateField, string> = {
  created: 'criado em',
  started: 'iniciado em',
  reviewed: 'revisado em',
  completed: 'concluído em',
};

export const ACTIVE_BADGE_HINT = 'Card em que o agente está trabalhando agora (current_card do .agent_obsidian)';

export function stateLabel(state: CardState): string {
  return STATE_LABELS[state];
}

export function stateHint(state: CardState): string {
  return `pasta ${state}`;
}

export function stateWithFolder(state: CardState): string {
  return `${STATE_LABELS[state]} (${state})`;
}

export function issuesHint(issues: readonly Issue[], severity: Issue['severity']): string {
  return issues
    .filter((issue) => issue.severity === severity)
    .map((issue) => issue.message)
    .join('\n');
}
