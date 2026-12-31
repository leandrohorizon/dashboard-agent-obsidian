import { stateLabel } from './labels';
import type { CardState } from './types';

export const COPIED_LABEL = 'Copiado — cole no agente';

export const PR_COPIED_LABEL = 'Copiado';

export const COPY_SECTION_HINT = 'Cada botão copia um texto pronto. Cole no seu agente para ele fazer o passo.';

export interface DialogText {
  title: string;
  body: string;
  confirmLabel: string;
}

export function copyButtonLabel(actionLabel: string): string {
  return `Copiar para colar no agente — ${actionLabel}`;
}

export function replaceActiveCardDialog(
  cardName: string,
  projectName: string,
  currentCardName: string,
): DialogText {
  return {
    title: `Trocar o card em que o agente trabalha em ${projectName}?`,
    body: `Hoje o agente está no card "${currentCardName}". Depois de confirmar, ele passa a trabalhar em "${cardName}". Nenhum card é apagado.`,
    confirmLabel: 'Trocar card',
  };
}

export function prepareProjectDialog(cardName: string, projectName: string): DialogText {
  return {
    title: `Preparar ${projectName} para o agente?`,
    body: `O projeto ${projectName} ainda não está preparado para o agente. Vamos criar nele um pequeno arquivo de configuração (.agent_obsidian) já com o card "${cardName}" como o card em que o agente trabalha.`,
    confirmLabel: 'Preparar e ativar',
  };
}

export function clearActiveCardDialog(projectName: string, currentCardName: string | null): DialogText {
  return {
    title: `Tirar o card ativo de ${projectName}?`,
    body: `O agente deixa de ter um card em andamento neste projeto: "${currentCardName ?? '(sem nome)'}" não será mais o card ativo. O card em si não é apagado e o resto da configuração do projeto não muda.`,
    confirmLabel: 'Tirar card ativo',
  };
}

export const CLEAR_ACTIVE_CARD_BUTTON = 'Tirar card ativo';

export const MOVE_MENU_BUTTON = 'Mover para…';

export const CARD_MENU_LABEL = 'Ações do card';

export const OPEN_BESIDE_LABEL = 'Abrir ao lado';

export const COPY_MENU_BUTTON = 'Copiar comando';

export const ACTIVATE_BUTTON = 'Ativar neste projeto';

export const OPEN_PR_LABEL = 'Abrir PR';

export const COPY_PR_LABEL = 'Copiar nome e link do PR';

export const CARD_FILE_MISSING = 'O arquivo do card não está mais no vault.';

export interface FlowMoveDialogText extends DialogText {
  copyLabel: string;
}

const SKIPPED_FLOW_WORK: Partial<Record<CardState, string>> = {
  '2.in_progress': 'o comando de iniciar também cria a branch de trabalho no projeto',
  '3.in_review': 'o comando de revisão também envia o código (push) e abre o PR',
  '4.done':
    'o comando de concluir também confere se o PR entrou (merge), faz a verificação depois da publicação e guarda o aprendizado na memória',
};

export function flowMoveDialog(cardName: string, to: CardState): FlowMoveDialogText {
  const skipped = SKIPPED_FLOW_WORK[to] ?? 'o comando do fluxo faz outros passos além de mover';
  return {
    title: `Mover "${cardName}" para ${stateLabel(to)}?`,
    body: `Aqui o card só muda de coluna. Pelo agente, ${skipped}. Isso não será feito.`,
    confirmLabel: 'Mover mesmo assim',
    copyLabel: 'Copiar o comando',
  };
}

export function moveConflictMessage(cardName: string, to: CardState): string {
  return `Não foi possível mover: já existe um card "${cardName}" em ${stateLabel(to)}.`;
}

export function moveDoneMessage(cardName: string, to: CardState): string {
  return `"${cardName}" movido para ${stateLabel(to)}.`;
}

export function moveFailedMessage(cardName: string, reason: string): string {
  return `Não foi possível mover "${cardName}": ${reason}`;
}

export function statusNotUpdatedMessage(cardName: string, reason: string): string {
  return `"${cardName}" mudou de coluna, mas o status do card não foi atualizado: ${reason}`;
}

export function activeCardPathKeptMessage(projectName: string, reason: string): string {
  return `${projectName}: o card ativo foi movido, mas o projeto ficou com o caminho antigo (${reason}). Ative o card de novo neste projeto.`;
}
