import { CARD_STATES, type CardState } from './types';

export interface CopyChoice {
  label: string;
  text: string;
}

export interface CardActionsInput {
  cardName: string;
  state: CardState;
  hasRepo: boolean;
  activationBlocker: string | null;
  prUrl: string | null;
  copies: CopyChoice[];
}

export interface ActivationChoice {
  enabled: boolean;
  blocker: string | null;
}

export interface CardActions {
  moveTargets: CardState[];
  copies: CopyChoice[];
  activation: ActivationChoice | null;
  prUrl: string | null;
  prCopyText: string | null;
}

const BOARD_SEGMENT = 'board';
const CARD_DEPTHS = [3, 4];

export function cardActions(input: CardActionsInput): CardActions {
  return {
    moveTargets: CARD_STATES.filter((state) => state !== input.state),
    copies: input.copies,
    activation: input.hasRepo ? { enabled: input.activationBlocker === null, blocker: input.activationBlocker } : null,
    prUrl: input.prUrl,
    prCopyText: input.prUrl === null ? null : `${input.cardName} -> ${input.prUrl}`,
  };
}

export function isCardNotePath(vaultPath: string): boolean {
  const segments = vaultPath.split('/');
  return (
    CARD_DEPTHS.includes(segments.length) &&
    segments[0] === BOARD_SEGMENT &&
    (CARD_STATES as readonly string[]).includes(segments[1]) &&
    vaultPath.toLowerCase().endsWith('.md')
  );
}

export function taskProgressLabel(pendingTasks: number, totalTasks: number): string | null {
  if (totalTasks === 0) return null;
  return `${totalTasks - pendingTasks} de ${totalTasks} tarefas feitas`;
}
