import { STATUS_BY_STATE } from './cardTemplate';
import { CARD_STATES, type CardState, type DateField } from './types';

export const FLOW_STATES: readonly CardState[] = ['2.in_progress', '3.in_review', '4.done'];

export const FLOW_COMMANDS: Partial<Record<CardState, string>> = {
  '2.in_progress': '/start-card',
  '3.in_review': '/review-card',
  '4.done': '/complete-card',
};

const DATE_FIELD_BY_STATE: Partial<Record<CardState, DateField>> = {
  '2.in_progress': 'started',
  '3.in_review': 'reviewed',
  '4.done': 'completed',
};

export type MovePlan =
  | { kind: 'same' }
  | { kind: 'invalid' }
  | { kind: 'conflict'; targetPath: string }
  | { kind: 'move'; targetPath: string; targetFolder: string; flow: boolean };

export function planMove(
  cardPath: string,
  from: CardState,
  to: CardState,
  existsInVault: (vaultPath: string) => boolean,
): MovePlan {
  if (from === to) return { kind: 'same' };

  const targetPath = moveTargetPath(cardPath, to);
  if (targetPath === null) return { kind: 'invalid' };
  if (existsInVault(targetPath)) return { kind: 'conflict', targetPath };

  return {
    kind: 'move',
    targetPath,
    targetFolder: targetPath.slice(0, targetPath.lastIndexOf('/')),
    flow: isFlowState(to),
  };
}

export function moveTargetPath(cardPath: string, to: CardState): string | null {
  const segments = cardPath.split('/');
  const [board, state, ...rest] = segments;
  if (board !== 'board' || !isCardState(state)) return null;
  if (rest.length < 1 || rest.length > 2 || rest.some((segment) => segment === '')) return null;
  return ['board', to, ...rest].join('/');
}

export function isFlowState(state: CardState): boolean {
  return FLOW_STATES.includes(state);
}

export function flowCommand(to: CardState, posixCardPath: string): string | null {
  const command = FLOW_COMMANDS[to];
  return command === undefined ? null : `${command} "${posixCardPath}"`;
}

export function applyMoveFrontmatter(
  frontmatter: Record<string, unknown>,
  to: CardState,
  today: string,
): void {
  frontmatter.status = [STATUS_BY_STATE[to]];

  const dateField = DATE_FIELD_BY_STATE[to];
  if (dateField !== undefined && isEmptyValue(frontmatter[dateField])) {
    frontmatter[dateField] = today;
  }
}

function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || String(value).trim() === '';
}

function isCardState(value: string | undefined): value is CardState {
  return value !== undefined && (CARD_STATES as readonly string[]).includes(value);
}
