export const COPIED_LABEL = 'Copiado — cole no agente';

export const COPY_SECTION_HINT = 'Cada botão copia um texto pronto. Cole no seu agente (Claude Code) para ele fazer o passo.';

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
