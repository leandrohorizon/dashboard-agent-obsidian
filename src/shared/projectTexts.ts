import type { DialogText } from './dialogTexts';

export type ConfigVerdict = 'ok' | 'repair' | 'blocked' | 'missing';

export const PROJECTS_TITLE = 'Projetos';

export const PROJECTS_INTRO =
  'Os repositórios que usam o fluxo de cards e o card em que cada um está trabalhando.';

export const PROJECT_COLUMNS = ['Projeto', 'Configuração', 'Card em andamento', 'Ações'] as const;

export const NO_ACTIVE_CARD = 'nenhum';

export const NO_PROJECTS_TEXT = 'Nenhum projeto registrado. Configure as raízes nas settings do plugin.';

export const OPEN_CARD_BUTTON = 'Abrir card';
export const OPEN_CARD_HELP = 'Abre no Obsidian o card em que o agente está trabalhando neste projeto.';
export const OPEN_FOLDER_BUTTON = 'Abrir pasta';
export const OPEN_FOLDER_HELP = 'Abre a pasta do projeto no gerenciador de arquivos.';
export const FIX_CONFIG_BUTTON = 'Corrigir configuração';
export const FIX_CONFIG_HELP = 'Acerta a configuração do projeto para o fluxo atual. Os cards não são tocados.';
export const CLEAR_CARD_HELP = 'O agente deixa de ter um card em andamento neste projeto. O card não é apagado.';

export function configLabel(verdict: ConfigVerdict): string {
  if (verdict === 'ok') return 'OK';
  if (verdict === 'missing') return 'Sem configuração';
  return 'Precisa corrigir';
}

const CHANGE_LABELS: Record<string, string> = {
  guidelines_path: 'o caminho das diretrizes',
  condensed_memory_path: 'o caminho da memória do projeto',
  version: 'a versão da configuração',
};

export function describeChange(change: string): string {
  if (change.startsWith('remove ')) return 'um campo antigo que não é mais usado';
  return CHANGE_LABELS[change] ?? 'um campo da configuração';
}

export function configMessage(verdict: ConfigVerdict, changes: string[], isNewerVersion = false): string {
  if (verdict === 'ok') return 'A configuração está em ordem.';
  if (verdict === 'missing') return 'Este projeto ainda não foi preparado para o agente.';
  if (isNewerVersion) return 'A configuração é de uma versão mais nova do fluxo. Atualize o plugin para usar este projeto.';
  if (verdict === 'blocked') return 'Não foi possível ler a configuração deste projeto.';
  const parts = [...new Set(changes.map(describeChange))];
  return parts.length === 0
    ? 'A configuração precisa ser corrigida.'
    : `Precisa corrigir: ${parts.join(', ')}.`;
}

export function configTooltip(
  version: string | null,
  technicalMessage: string,
): string {
  const parts = ['Arquivo .agent_obsidian'];
  if (version !== null) parts.push(`versão ${version}`);
  parts.push(technicalMessage);
  return parts.join(' · ');
}

export function cardProblemText(code: string): string {
  if (code === 'not_found') return 'O card não existe mais.';
  if (code === 'not_markdown') return 'O arquivo do card não é uma nota.';
  if (code === 'outside_board') return 'O card está fora do quadro do vault deste projeto.';
  if (code === 'outside_state_folder') return 'O card não está em nenhuma coluna do quadro.';
  if (code.startsWith('unknown_state:')) return 'O card está numa coluna que o quadro não conhece.';
  return 'Há um problema com o card ativo.';
}

export function projectsSummary(
  total: number,
  hidden: number,
  showingAll: boolean,
  fromIndex: boolean,
  rootsCount: number,
): string {
  const shown = showingAll ? total : total - hidden;
  const place = fromIndex ? '' : ` · ${rootsCount} pasta(s) de busca`;
  return `${shown} projeto(s)${place}`;
}

export function toggleUnconfiguredLabel(hidden: number, showing: boolean): string {
  return showing
    ? 'Esconder projetos sem configuração'
    : `Mostrar projetos sem configuração (${hidden})`;
}

export function indexDiscardedText(count: number): string {
  return `${count} projeto(s) da lista foram ignorados porque a pasta não existe mais ou o registro está incompleto. Atualize a lista de projetos para refazer.`;
}

export function discoveryErrorText(scope: 'root' | 'project', message: string): string {
  const where = scope === 'root' ? 'Uma pasta de busca' : 'Um projeto';
  return `${where} não pôde ser lido: ${message}.`;
}

export const DISCOVERY_ERRORS_TITLE = 'Alguns projetos não puderam ser lidos';

export function duplicatesText(count: number): string {
  return `${count} projeto(s) apareciam mais de uma vez; só a primeira entrada é mostrada.`;
}

export function fixConfigDialog(projectName: string, changes: string[]): DialogText {
  const parts = [...new Set(changes.map(describeChange))];
  const what = parts.length === 0 ? 'a configuração' : parts.join(', ');
  return {
    title: `Corrigir a configuração de ${projectName}?`,
    body: `Vamos acertar ${what} no arquivo de configuração do projeto. O card ativo e os cards do quadro não mudam.`,
    confirmLabel: FIX_CONFIG_BUTTON,
  };
}

export function fixConfigOutcomeText(kind: 'ok' | 'repaired' | 'unchanged' | 'blocked', detail: string): string {
  if (kind === 'repaired') return 'Configuração corrigida.';
  if (kind === 'unchanged') return 'A configuração já estava em ordem.';
  if (kind === 'ok') return 'Pronto.';
  return `Não foi possível corrigir a configuração (${detail}).`;
}

export function clearOutcomeText(kind: 'ok' | 'repaired' | 'unchanged' | 'blocked', detail: string): string {
  if (kind === 'blocked') return `Não foi possível tirar o card ativo (${detail}).`;
  return 'O agente não tem mais um card ativo neste projeto.';
}

export function visibleProjects<T extends { verdict: ConfigVerdict }>(
  statuses: T[],
  showUnconfigured: boolean,
): T[] {
  return showUnconfigured ? statuses : statuses.filter((status) => status.verdict !== 'missing');
}
