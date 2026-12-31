import * as nodePath from 'path';
import { countTasks, extractSection, isEmptySection } from '../src/shared/text';
import { canScrollColumns, columnScrollTarget } from '../src/shared/columnScroll';
import { formatDateBr, parseDateValue, parseDateMap, sortWithEmptyLast } from '../src/shared/dates';
import { STATE_LABELS, issuesHint, stateLabel, stateWithFolder } from '../src/shared/labels';
import {
  COPIED_LABEL,
  COPY_PR_LABEL,
  PR_COPIED_LABEL,
  clearActiveCardDialog,
  copyButtonLabel,
  flowMoveDialog,
  moveConflictMessage,
  prepareProjectDialog,
  replaceActiveCardDialog,
} from '../src/shared/dialogTexts';
import { validateCard } from '../src/shared/validation';
import { normalizeOrigin, normalizeWorkType, originLabel, resolveOwner, showsOriginBadge } from '../src/shared/cardMeta';
import { CARD_STATES, DATE_FIELDS, type BoardCard } from '../src/shared/types';
import { fillCardTemplate, sanitizeCardName, templatePathForWorkType } from '../src/shared/cardTemplate';
import { isDivergent, normalizeStatus } from '../src/shared/status';
import { normalizeRepo, pickByRepo, pullRequestLabel, repoLeaf } from '../src/shared/repo';
import { normalizeFeature } from '../src/shared/features';
import { substitutePlaceholders, validateActions, actionsForCard, withoutPullRequestCopy } from '../src/shared/actions';
import {
  evaluateAgentState,
  readCurrentCard,
  serializeAgentState,
} from '../src/shared/state';
import {
  addUniquePath,
  expandHome,
  isPathInside,
  normalizeProjectName,
  resolveProjectKey,
} from '../src/shared/paths';
import { discoverProjects, memoryProjectName, type FsProbe } from '../src/projects/registry';
import * as projectTexts from '../src/shared/projectTexts';
import { readRepoSlug } from '../src/projects/remotes';
import {
  projectIndexPath,
  readProjectIndex,
  registryFromIndex,
  type ProjectIndexDeps,
} from '../src/projects/projectIndex';
import {
  applyFilterRules,
  availableFieldValues,
  emptyFilterRules,
  hasActiveRules,
  parseFilterRules,
  setRuleOperator,
  toggleRuleValue,
  legacyRule,
  ruleSummary,
  searchOptions,
  statesSummary,
  matchesRule,
  emptyResultKind,
  EMPTY_RESULT_MESSAGES,
  shownStates,
  type FilterRule,
  type FilterRules,
} from '../src/shared/filters';
import { WORK_TYPES } from '../src/shared/cardTemplate';
import { WORK_TYPE_COLORS, showsWorkTypeBadge, workTypeBadgeClass } from '../src/shared/workTypes';
import { applyMoveFrontmatter, flowCommand, isFlowState, planMove } from '../src/shared/cardMove';
import { cardActions, isCardNotePath, taskProgressLabel, type CardActionsInput } from '../src/shared/cardActions';
import * as nodeFs from 'fs';
import * as nodeOs from 'os';
import {
  activateCurrentCard,
  clearCurrentCard,
  initializeStateFile,
  readState,
  relocateCurrentCard,
  repairStateFile,
  writeWithConcurrencyCheck,
} from '../src/state/agentStateStore';

let passed = 0;
const failures: string[] = [];

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed += 1;
    return;
  }
  failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

function equal<T>(name: string, actual: T, expected: T): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  check(name, ok, `esperado ${JSON.stringify(expected)}, obtido ${JSON.stringify(actual)}`);
}

const CARD = [
  '---',
  'status: In Progress',
  '---',
  '',
  '### Descrição',
  'Texto qualquer.',
  '```',
  '### Tarefas',
  '- [ ] dentro do fence',
  '```',
  '',
  '### Tarefas',
  '- [ ] aberta',
  '- [x] fechada',
  '  - [ ] aninhada aberta',
  '',
].join('\n');

check('seção para no próximo heading', !(extractSection(CARD, 'Descrição') ?? '').includes('- [ ] aberta'));
equal('tarefas contadas só na seção', countTasks(extractSection(CARD, 'Tarefas')), {
  pending: 2,
  done: 1,
  total: 3,
});
equal('seção ausente retorna null', extractSection(CARD, 'Discussões'), null);
check('seção com só blockquote é vazia', isEmptySection('> instrução\n'));
check('seção com texto não é vazia', !isEmptySection('algo'));

const CARD_WITH_SUBHEADINGS = [
  '### Descrição',
  '',
  '> instrução do template',
  '',
  '## Objetivo',
  'conteúdo real da descrição',
  '',
  '## Contexto',
  'mais conteúdo',
  '',
  '### Dependências',
  '- [[card-a]]',
].join('\n');
check(
  'Descrição não engole a seção seguinte',
  !(extractSection(CARD_WITH_SUBHEADINGS, 'Descrição') ?? '').includes('[[card-a]]'),
);
const CARD_WITH_CANONICAL_H2 = ['### Descrição', 'texto', '## Discussões', 'conversa'].join('\n');
check(
  'heading canônico de nível menor fecha a seção',
  !(extractSection(CARD_WITH_CANONICAL_H2, 'Descrição') ?? '').includes('conversa'),
);

const DATE_CASES: Array<[string, unknown]> = [
  ['data YAML', new Date(Date.UTC(2026, 9, 23))],
  ['string ISO', '2026-10-23'],
];
for (const [label, raw] of DATE_CASES) {
  const parsed = parseDateValue(raw);
  equal(`data ${label}`, parsed.kind === 'valid' ? parsed.iso : parsed.kind, '2026-10-23');
}
equal('data impossível é inválida', parseDateValue('2026-02-30').kind, 'invalid');
equal('data vazia', parseDateValue('').kind, 'empty');
equal('data nula', parseDateValue(null).kind, 'empty');

const dates = ['2026-01-01', '', '2026-03-01', 'inválida'];
equal(
  'vazio sempre no fim (asc)',
  sortWithEmptyLast(dates, (value) => parseDateValue(value), 'asc'),
  ['2026-01-01', '2026-03-01', '', 'inválida'],
);
equal(
  'vazio sempre no fim (desc)',
  sortWithEmptyLast(dates, (value) => parseDateValue(value), 'desc'),
  ['2026-03-01', '2026-01-01', '', 'inválida'],
);

equal('status em lista de um item', normalizeStatus(['Done']), { value: 'Done', kind: 'ok' });
equal('status vazio', normalizeStatus('').kind, 'missing');
equal('status desconhecido', normalizeStatus('Paused').kind, 'unknown');
equal('status em lista de vários', normalizeStatus(['A', 'B']).kind, 'list');
check('divergência detectada', isDivergent('2.in_progress', normalizeStatus('Done')));
check('sem divergência quando bate', !isDivergent('4.done', normalizeStatus('Done')));
check('backlog nunca diverge', !isDivergent('0.backlog', normalizeStatus('Done')));
check('status ausente não diverge', !isDivergent('2.in_progress', normalizeStatus('')));

equal('repo https com .git', normalizeRepo('https://github.com/leandrohorizon/agent_obsidian.git'), 'github.com/leandrohorizon/agent_obsidian');

const SLUG_PARITY_WITH_INDEX_PROJECTS: Array<[string, string | null]> = [
  ['git@github.com:leandrohorizon/third-hand.git', 'github.com/leandrohorizon/third-hand'],
  ['https://github.com/leandrohorizon/third-hand', 'github.com/leandrohorizon/third-hand'],
  ['https://token@github.com/LeandroHorizon/third-hand/', 'github.com/leandrohorizon/third-hand'],
  ['ssh://git@github.com/leandrohorizon/third-hand.git', 'github.com/leandrohorizon/third-hand'],
  ['https://github.com/o/r.git/', 'github.com/o/r.git'],
  ['git+ssh://git@gitlab.com/grupo/sub/r.git', 'gitlab.com/grupo/sub/r'],
  ['http://host:8080/o/r', 'host/8080/o/r'],
  ['git://github.com/o/r', 'github.com/o/r'],
  ['  https://github.com/o/r  ', 'github.com/o/r'],
  ['', null],
  ['Local (sem remote configurado)', null],
  ['github.com/r', null],
];
for (const [url, expected] of SLUG_PARITY_WITH_INDEX_PROJECTS) {
  equal(`repo igual ao normalize_repo_slug: ${JSON.stringify(url)}`, normalizeRepo(url), expected);
}
equal('folha do repo no formato host/owner/repo', repoLeaf('github.com/leandrohorizon/third-hand'), 'third-hand');
equal('rótulo do PR do GitHub', pullRequestLabel('https://github.com/leandrohorizon/agent_obsidian/pull/23'), 'agent_obsidian#23');
equal('rótulo do PR aberto na aba de arquivos', pullRequestLabel('https://github.com/o/r/pull/7/files#diff'), 'r#7');
equal('número do PR não casa com prefixo de outro número', pullRequestLabel('https://github.com/o/r/pull/7x'), 'PR');
equal('rótulo do PR com âncora', pullRequestLabel('https://github.com/o/r/pull/7#issuecomment-1'), 'r#7');
equal('rótulo do MR do GitLab', pullRequestLabel('https://gitlab.com/grupo/app/-/merge_requests/12'), 'app#12');
equal('URL sem número de PR vira rótulo genérico', pullRequestLabel('https://example.com/qualquer'), 'PR');

const ownedProjects = [
  { name: 'third_arm', slug: 'github.com/leandrohorizon/third-hand' },
  { name: 'agent_obsidian', slug: 'github.com/leandrohorizon/agent_obsidian' },
  { name: 'agent_obsidian_copia', slug: 'github.com/leandrohorizon/agent_obsidian' },
  { name: 'outro', slug: null },
];
const pickOwner = (repo: string): string | null =>
  pickByRepo(repo, ownedProjects, (project) => project.slug, (project) => project.name)?.name ?? null;
equal(
  'card com repo ssh casa com projeto indexado a partir de https',
  pickOwner(normalizeRepo('git@github.com:LeandroHorizon/third-hand.git') ?? ''),
  'third_arm',
);
equal('clones do mesmo repo desempatam pelo nome da pasta', pickOwner('github.com/leandrohorizon/agent_obsidian'), 'agent_obsidian');
equal('card com repo sem match não resolve por nome de pasta', pickOwner('github.com/outra-org/outro'), null);
equal(
  'clones sem pasta com o nome do repo ficam indeterminados',
  pickByRepo('github.com/o/r', [{ name: 'a', slug: 'github.com/o/r' }, { name: 'b', slug: 'github.com/o/r' }], (item) => item.slug, (item) => item.name),
  null,
);

equal('feature válida', normalizeFeature('dashboard-obsidian'), { value: 'dashboard-obsidian', invalid: false });
equal('feature lista usa o primeiro', normalizeFeature(['um-dois', 'tres']), { value: 'um-dois', invalid: false });
equal('feature inválida', normalizeFeature('Dashboard_Obsidian').invalid, true);
equal('feature vazia', normalizeFeature(''), { value: null, invalid: false });

const goodActions = validateActions([
  { id: 'start-card', label: 'iniciar', states: ['1.not_started'], text: '/start-card "{{name}}"' },
]);
equal('ação válida', goodActions.actions.length, 1);
equal(
  'estado inválido desabilita a ação',
  validateActions([{ id: 'x', label: 'l', states: ['9.invalido'], text: 'y' }]).actions.length,
  0,
);
check(
  'placeholder desconhecido é reportado',
  validateActions([{ id: 'x', label: 'l', states: ['4.done'], text: '{{desconhecido}}' }]).errors.some(
    (message) => message.includes('{{desconhecido}}'),
  ),
);
check('id duplicado é reportado', validateActions([
  { id: 'a', label: 'l', states: ['4.done'], text: 'x' },
  { id: 'a', label: 'l', states: ['4.done'], text: 'y' },
]).errors.some((message) => message.includes('duplicado')));
equal(
  'substituição preserva desconhecido',
  substitutePlaceholders('/start-card "{{name}}" {{path}} {{oauth}}', {
    name: 'card x',
    path: 'p',
    link: 'obsidian://open?vault=v&file=f',
    wikilink: '[[card x]]',
    pr: 'org/repo#1',
    pr_url: 'https://github.com/org/repo/pull/1',
    project: 'pr',
    feature: 'f',
    branch: 'b',
  }),
  '/start-card "card x" p {{oauth}}',
);
equal(
  'todos os placeholders do dashboard são válidos',
  validateActions([
    {
      id: 'copy-all',
      label: 'tudo',
      states: ['4.done'],
      onlyWithPr: true,
      text: '{{name}} {{path}} {{link}} {{wikilink}} {{pr}} {{pr_url}} {{project}} {{feature}} {{branch}}',
    },
  ]).errors,
  [],
);
check(
  'onlyWithPr não booleano é erro',
  validateActions([{ id: 'x', label: 'l', states: ['4.done'], onlyWithPr: 'sim', text: 'y' }]).errors.some(
    (message) => message.includes('onlyWithPr'),
  ),
);


const prActions = validateActions([
  { id: 'start-card', label: 'iniciar', states: ['1.not_started'], text: 'c' },
  { id: 'work-on-card', label: 'trabalhar', states: ['2.in_progress'], text: 'a' },
  { id: 'copy-pr', label: 'PR', states: ['2.in_progress'], onlyWithPr: true, text: 'b' },
]).actions;
equal(
  'ação de PR escondida sem PR',
  actionsForCard(prActions, { state: '2.in_progress', hasPr: false }).map((action) => action.id),
  ['work-on-card'],
);
equal(
  'ação de PR aparece com PR',
  actionsForCard(prActions, { state: '2.in_progress', hasPr: true }).map((action) => action.id),
  ['work-on-card', 'copy-pr'],
);

{
  const saved = validateActions([
    { id: 'work-on-card', label: 'trabalhar', states: ['2.in_progress'], text: 'a' },
    { id: 'copy-pr', label: 'nome e link do PR', states: ['2.in_progress'], onlyWithPr: true, text: '{{pr}} -> {{pr_url}}' },
    { id: 'pr-markdown', label: 'PR em markdown', states: ['2.in_progress'], onlyWithPr: true, text: '[{{pr}}]({{pr_url}})' },
  ]).actions;
  equal(
    'cópia do PR salva nas settings sai dos comandos e as outras ações ficam',
    withoutPullRequestCopy(saved).map((action) => action.id),
    ['work-on-card', 'pr-markdown'],
  );
}

const VAULT = nodePath.join(nodePath.sep === '\\' ? 'C:\\vault' : '/vault');
const STATE_OK = JSON.stringify({
  version: '2.0',
  vault_path: VAULT,
  guidelines_path: nodePath.join(VAULT, 'guidelines'),
  condensed_memory_path: nodePath.join(VAULT, 'condensed memory', 'projects', 'proj.md'),
  current_card: null,
});

equal('state 2.0 não precisa de reparo', evaluateAgentState(STATE_OK, { vaultPath: VAULT, projectName: 'proj' }).kind, 'ok');
equal(
  'BOM não impede o parse do state',
  evaluateAgentState(`\uFEFF${STATE_OK}`, { vaultPath: VAULT, projectName: 'proj' }).kind,
  'ok',
);

const STATE_OLD = JSON.stringify({
  version: '1.0',
  guidelines_path: '/old/guidelines',
  conduct_path: '/old/conduct.md',
  condensed_memory_path: '/old/memory.md',
  chave_desconhecida: 'preservar',
});
const repaired = evaluateAgentState(STATE_OLD, { vaultPath: VAULT, projectName: 'proj' });
check('state 1.0 é reparado', repaired.kind === 'repair');
if (repaired.kind === 'repair') {
  equal('chave desconhecida preservada', repaired.data.chave_desconhecida, 'preservar');
  equal('conduct_path removido', 'conduct_path' in repaired.data, false);
}

function verdictForVersion(version: unknown): string {
  const state = JSON.stringify({ ...JSON.parse(STATE_OK), version });
  const verdict = evaluateAgentState(state, { vaultPath: VAULT, projectName: 'proj' });
  return verdict.kind === 'blocked' ? verdict.code : verdict.kind;
}
for (const version of ['2.0.1', '2.1', 2.5, '2.10', '3.0']) {
  equal(`versão ${version} é mais nova e bloqueia`, verdictForVersion(version), 'future-version');
}
for (const version of ['1.0', '1.9', '', undefined]) {
  equal(`versão ${version} continua reparável`, verdictForVersion(version), 'repair');
}

const broken = evaluateAgentState('{ "version": "2.0", ', { vaultPath: VAULT, projectName: 'proj' });
equal('json truncado bloqueia', broken.kind === 'blocked' ? broken.code : broken.kind, 'invalid-json');

equal(
  'current_card lido',
  readCurrentCard({ current_card: { name: 'n', path: 'p' } }),
  { name: 'n', path: 'p' },
);
equal('current_card nulo', readCurrentCard({ current_card: null }), { name: null, path: null });

{
  const lefts = [0, 170, 340, 380, 550];
  equal('próxima coluna a partir do início', columnScrollTarget(lefts, 0, 500, 'next'), 170);
  equal('próxima coluna a partir do meio de uma coluna', columnScrollTarget(lefts, 200, 500, 'next'), 340);
  equal('próxima coluna estreita é uma parada', columnScrollTarget(lefts, 340, 500, 'next'), 380);
  equal('próxima coluna não passa do fim', columnScrollTarget(lefts, 380, 500, 'next'), 500);
  equal('coluna anterior a partir do fim', columnScrollTarget(lefts, 500, 500, 'previous'), 380);
  equal('coluna anterior ignora arredondamento', columnScrollTarget(lefts, 170.4, 500, 'previous'), 0);
  equal('próxima coluna ignora arredondamento', columnScrollTarget(lefts, 169.6, 500, 'next'), 340);
  equal('início só avança', [canScrollColumns(0, 500, 'previous'), canScrollColumns(0, 500, 'next')], [false, true]);
  equal('fim só volta', [canScrollColumns(499.6, 500, 'previous'), canScrollColumns(499.6, 500, 'next')], [true, false]);
  equal('board que cabe não rola', [canScrollColumns(0, 0, 'previous'), canScrollColumns(0, 0, 'next')], [false, false]);
}

equal('nome do projeto normalizado', normalizeProjectName('C:\\Users\\x\\agent-obsidian'), 'agent_obsidian');
equal('nome com espaço', normalizeProjectName('/tmp/third hand'), 'third_hand');
check('path contido', isPathInside('/vault/board/2.in_progress/a.md', '/vault/board'));
check('path com .. não é contido', !isPathInside('/vault/board/../fora.md', nodePath.join('/vault', 'board')));
equal('expandHome', expandHome('~/projetos', '/home/user'), nodePath.join('/home/user', 'projetos'));

const rootDir = nodePath.resolve('fixture-workspace');
const manualDir = nodePath.resolve('fixture-manual');
const files: Record<string, FsProbe> = {
  [rootDir]: 'dir',
  [nodePath.join(rootDir, 'proj-a')]: 'dir',
  [nodePath.join(rootDir, 'proj-a', '.agent_obsidian')]: 'file',
  [nodePath.join(rootDir, 'proj-b')]: 'dir',
  [nodePath.join(rootDir, 'proj-b', '.agent_obsidian')]: 'file',
  [nodePath.join(rootDir, 'sem-state')]: 'dir',
  [nodePath.join(rootDir, '.oculto')]: 'dir',
  [nodePath.join(rootDir, '.oculto', '.agent_obsidian')]: 'file',
  [nodePath.join(rootDir, 'node_modules')]: 'dir',
  [nodePath.join(rootDir, 'node_modules', '.agent_obsidian')]: 'file',
  [nodePath.join(rootDir, 'proj-a', 'nested')]: 'dir',
  [nodePath.join(rootDir, 'proj-a', 'nested', '.agent_obsidian')]: 'file',
  [nodePath.join(manualDir, 'proj-d')]: 'dir',
  [nodePath.join(manualDir, 'proj-d', '.agent_obsidian')]: 'file',
  [nodePath.join(manualDir, 'proj-c')]: 'dir',
  [nodePath.join(manualDir, 'proj-c', '.agent_obsidian')]: 'file',
};
const registry = discoverProjects(
  {
    roots: [rootDir, nodePath.join(rootDir, 'inexistente')],
    extraProjects: [nodePath.join(manualDir, 'proj-c'), nodePath.join(manualDir, 'proj-d'), nodePath.join(manualDir, 'sumiu')],
    excludedPaths: [nodePath.join(manualDir, 'proj-c')],
  },
  {
    homeDir: '/home/user',
    probe: (path) => files[path] ?? 'missing',
    listDirectories: (path) => {
      const prefix = path.endsWith(nodePath.sep) ? path : path + nodePath.sep;
      const names = Object.keys(files)
        .filter((entry) => entry.startsWith(prefix))
        .map((entry) => entry.slice(prefix.length).split(nodePath.sep)[0]);
      return [...new Set(names)];
    },
  },
);
equal('projetos descobertos nas raízes e na lista manual', registry.projects.map((project) => project.name), ['proj_a', 'proj_b', 'proj_d']);
check(
  'raiz inexistente gera erro',
  registry.errors.some((error) => error.scope === 'root' && error.path.includes('inexistente')),
);
check(
  'projeto manual inexistente gera erro',
  registry.errors.some((error) => error.scope === 'project'),
);

const indexRoot = nodePath.resolve('/workspace');
const indexFile = projectIndexPath(nodePath.resolve('/vault'));
const indexedPath = (name: string): string => nodePath.join(indexRoot, name);
const indexFs = (text: string | null, directories: string[]): ProjectIndexDeps => ({
  readFile: () => text ?? '',
  probe: (path) => {
    if (path === indexFile) return text === null ? 'missing' : 'file';
    return directories.includes(path) ? 'dir' : 'missing';
  },
});
const indexText = (entries: unknown): string => JSON.stringify(entries);
const validIndex = indexText([
  { name: 'third_arm', path: indexedPath('third_arm'), repo: 'github.com/leandrohorizon/third-hand' },
  { name: 'sem_git', path: indexedPath('sem_git'), repo: '' },
  { name: 'sumiu', path: indexedPath('sumiu'), repo: 'github.com/o/sumiu' },
  { name: 'sem_path', repo: 'github.com/o/x' },
  'texto solto',
]);
const presentDirectories = [indexedPath('third_arm'), indexedPath('sem_git'), indexedPath('manual')];

equal('índice ausente cai na varredura', readProjectIndex(indexFile, indexFs(null, [])), null);
equal('índice com JSON inválido cai na varredura', readProjectIndex(indexFile, indexFs('{ quebrado', [])), null);
equal('índice que não é lista cai na varredura', readProjectIndex(indexFile, indexFs('{"name": "x"}', [])), null);
const indexWithBom = readProjectIndex(indexFile, indexFs('\ufeff[]', []));
equal('índice com BOM é lido', indexWithBom, { projects: [], discarded: 0 });

const parsedIndex = readProjectIndex(indexFile, indexFs(validIndex, presentDirectories));
equal(
  'índice válido lista as pastas existentes',
  parsedIndex?.projects.map((project) => [project.name, project.repo]),
  [['third_arm', 'github.com/leandrohorizon/third-hand'], ['sem_git', null]],
);
equal('entrada inválida ou com path inexistente é descartada e contada', parsedIndex?.discarded, 3);

if (parsedIndex !== null) {
  const indexedRegistry = registryFromIndex(
    parsedIndex,
    {
      roots: [],
      extraProjects: [indexedPath('manual'), indexedPath('third_arm'), indexedPath('manual-sumiu')],
      excludedPaths: [indexedPath('sem_git')],
    },
    { homeDir: '/home/user', probe: indexFs(validIndex, presentDirectories).probe },
  );
  equal(
    'índice lista projeto sem .agent_obsidian, aplica exclusões e une manuais',
    indexedRegistry.projects.map((project) => [project.name, project.source, project.repo ?? 'ler-remote']),
    [['manual', 'manual', 'ler-remote'], ['third_arm', 'index', 'github.com/leandrohorizon/third-hand']],
  );
  check('manual já indexado não vira duplicado', indexedRegistry.duplicates.length === 0);
  check(
    'manual inexistente fora do índice gera erro',
    indexedRegistry.errors.some((error) => error.path === indexedPath('manual-sumiu')),
  );
}

equal(
  'mesma chave para caminhos equivalentes',
  resolveProjectKey(rootDir + nodePath.sep) === resolveProjectKey(rootDir),
  true,
);

const baseCard: BoardCard = {
  path: 'board/2.in_progress/x.md',
  basename: 'x',
  state: '2.in_progress',
  repo: 'org/repo',
  repoRaw: 'https://github.com/org/repo.git',
  status: normalizeStatus('In Progress'),
  feature: 'dashboard-obsidian',
  featureInvalid: false,
  workType: 'implementation',
  workTypeInvalid: false,
  owner: null,
  origin: null,
  originInvalid: false,
  dates: parseDateMap({ created: '2026-10-30' }, DATE_FIELDS),
  mtime: Date.UTC(2026, 9, 30),
  pendingTasks: 1,
  doneTasks: 0,
  totalTasks: 1,
  prUrl: null,
  prInvalid: false,
  sections: { 'Descrição': 'texto', 'Tarefas': '- [ ] a' },
};

const cardIssues = validateCard(baseCard);
check('work_type válido não gera issue', !cardIssues.some((issue) => issue.code === 'invalid-work-type'));
check(
  'work_type fora da lista é erro',
  validateCard({ ...baseCard, workType: 'feature', workTypeInvalid: true }).some(
    (issue) => issue.code === 'invalid-work-type' && issue.severity === 'error',
  ),
);

equal('work_type ausente conta como implementation', normalizeWorkType(undefined), { value: 'implementation', invalid: false });
equal('work_type vazio conta como implementation', normalizeWorkType('  '), { value: 'implementation', invalid: false });
equal('work_type válido é mantido', normalizeWorkType('epic'), { value: 'epic', invalid: false });
equal('work_type desconhecido é sinalizado', normalizeWorkType('feature'), { value: 'feature', invalid: true });
equal('owner preenchido vence pr_author', resolveOwner('leandrohorizon', 'outra-pessoa'), 'leandrohorizon');
equal('owner vazio cai no pr_author', resolveOwner('', 'outra-pessoa'), 'outra-pessoa');
equal('sem owner nem pr_author fica sem owner', resolveOwner(null, '   '), null);
check(
  'Discussões ausente continua avisando',
  cardIssues.some((issue) => issue.code === 'missing-discussions'),
);
check(
  'card sem descrição continua erro',
  validateCard({ ...baseCard, sections: { Tarefas: '- [ ] a' } }).some(
    (issue) => issue.code === 'missing-description' && issue.severity === 'error',
  ),
);
check(
  'card com Descrição em subseções H2 não é acusado',
  !validateCard({
    ...baseCard,
    sections: {
      'Descrição': extractSection(CARD_WITH_SUBHEADINGS, 'Descrição'),
      Tarefas: '- [ ] a',
    },
  }).some((issue) => issue.code === 'missing-description'),
);

const completeCard: BoardCard = { ...baseCard, sections: { ...baseCard.sections, 'Discussões': 'conversa' } };
const issueCases: Array<[string, Partial<BoardCard>, string]> = [
  ['sem tarefas', { totalTasks: 0 }, 'missing-tasks:error'],
  ['feature inválida', { feature: 'X_y', featureInvalid: true }, 'invalid-feature:error'],
  ['sem feature', { feature: null }, 'missing-feature:warning'],
  ['sem status', { status: normalizeStatus('') }, 'missing-status:warning'],
  ['status desconhecido', { status: normalizeStatus('Paused') }, 'unknown-status:warning'],
  ['status diferente da pasta', { status: normalizeStatus('Done') }, 'divergent-status:warning'],
  ['data inválida', { dates: parseDateMap({ started: '31/12' }, DATE_FIELDS) }, 'invalid-date-started:warning'],
  ['PR inválido', { prUrl: 'x', prInvalid: true }, 'invalid-pr:warning'],
];
const issueCodes = (card: BoardCard): string[] => validateCard(card).map((issue) => `${issue.code}:${issue.severity}`);
equal('card completo não gera aviso', issueCodes(completeCard), []);
for (const [label, change, expected] of issueCases) equal(`validação: ${label}`, issueCodes({ ...completeCard, ...change }), [expected]);
equal('validação: tarefa concluída cobra o registro do que foi feito', issueCodes({ ...completeCard, doneTasks: 1 }), [
  'missing-technical-notes:error',
  'missing-knowledge:warning',
]);

equal('nome de card remove caracteres inválidos', sanitizeCardName('a/b:c*d?"e"f<g>h|i'), 'a b c d e f g h i');
equal('nome de card colapsa espaços', sanitizeCardName('  dois   espaços  '), 'dois espaços');
equal('nome de card vazio', sanitizeCardName('   '), '');

const templateText = [
  '---',
  'repo:',
  'branch:',
  'work_type: implementation',
  'status:',
  '  - Not Started',
  'feature:',
  'created:',
  'started:',
  'reviewed:',
  'completed:',
  'depends_on:',
  'dependents:',
  '---',
  '',
  '### Descrição',
  'texto',
].join('\n');
const filled = fillCardTemplate(templateText, {
  repo: '',
  branch: '',
  status: 'In Progress',
  feature: 'dashboard-obsidian',
  created: '2026-10-30',
  owner: 'leandrohorizon',
  origin: 'user',
});
const filledFrontmatter = /^---\n([\s\S]*?)\n---/.exec(filled)?.[1] ?? '';
const filledKeys = filledFrontmatter
  .split('\n')
  .map((line) => /^([A-Za-z_][A-Za-z0-9_]*):/.exec(line)?.[1])
  .filter((key): key is string => key !== undefined);

check('status vira lista com o valor da pasta', filledFrontmatter.includes('status:\n  - In Progress'));
check('feature preenchida', filledFrontmatter.includes('feature: dashboard-obsidian'));
check('created preenchido', filledFrontmatter.includes('created: 2026-10-30'));
check('frontmatter começa com repo vazio', filled.startsWith('---\nrepo: \n'), filled.slice(0, 20));
check('work_type vem do template', filledFrontmatter.includes('work_type: implementation'));
const filledWithOwner = fillCardTemplate(templateText.replace('completed:', 'completed:\nowner:'), {
  repo: '',
  branch: '',
  status: 'Not Started',
  feature: '',
  created: '2026-10-30',
  owner: 'leandrohorizon',
  origin: 'user',
});
check('template com owner: recebe o owner padrão', filledWithOwner.includes('\nowner: leandrohorizon\n'));
equal('ordem das chaves do template preservada', filledKeys, [
  'repo',
  'branch',
  'work_type',
  'status',
  'feature',
  'created',
  'started',
  'reviewed',
  'completed',
  'depends_on',
  'dependents',
]);
check('corpo do template preservado', filled.includes('### Descrição') && filled.includes('texto'));
equal('template sem frontmatter volta intacto', fillCardTemplate('# só corpo', {
  repo: '',
  branch: '',
  status: 'Not Started',
  feature: '',
  created: '2026-10-30',
  owner: '',
  origin: 'user',
}), '# só corpo');
equal('caminho do template por tipo', templatePathForWorkType('epic'), 'templates/card/epic.md');

const tempDir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'aob-state-'));const stateFile = nodePath.join(tempDir, '.agent_obsidian');
const stateContext = { vaultPath: VAULT, projectName: 'proj' };
const memoryPath = nodePath.join(VAULT, 'condensed memory', 'projects', 'proj.md');
const guidelines = nodePath.join(VAULT, 'guidelines');

nodeFs.writeFileSync(stateFile, JSON.stringify({ version: '1.0', guidelines_path: '/old' }), 'utf8');
equal('reparo em arquivo real', repairStateFile(stateFile, stateContext).kind, 'repaired');
const repairedText = nodeFs.readFileSync(stateFile, 'utf8');
const repairedData = JSON.parse(repairedText);
equal('arquivo reparado tem version 2.0', repairedData.version, '2.0');
equal('arquivo reparado aponta guidelines', repairedData.guidelines_path, guidelines);
equal('arquivo reparado aponta memória', repairedData.condensed_memory_path, memoryPath);
equal('reparo é idempotente no arquivo', repairStateFile(stateFile, stateContext).kind, 'unchanged');

const snapshotBeforeEdit = readState(stateFile).snapshot;
nodeFs.writeFileSync(stateFile, repairedText.replace('"2.0"', '"2.0" '), 'utf8');
const concurrentWrite = writeWithConcurrencyCheck(
  stateFile,
  serializeAgentState({ version: '2.0' }),
  snapshotBeforeEdit,
);
check(
  'mensagem de concorrência',
  concurrentWrite.ok === false && concurrentWrite.reason === 'changed',
  JSON.stringify(concurrentWrite),
);

const fullState = {
  version: '2.0',
  vault_path: VAULT,
  guidelines_path: guidelines,
  condensed_memory_path: memoryPath,
  current_card: { name: 'card x', path: nodePath.join(VAULT, 'board', '2.in_progress', 'card x.md') },
  chave_extra: 'preservar',
};
nodeFs.writeFileSync(stateFile, JSON.stringify(fullState), 'utf8');
const clearSnapshot = readState(stateFile).snapshot;
equal(
  'limpar current_card',
  clearSnapshot === null ? 'sem snapshot' : clearCurrentCard(stateFile, clearSnapshot, stateContext).kind,
  'ok',
);
const cleared = JSON.parse(nodeFs.readFileSync(stateFile, 'utf8'));
equal('current_card virou null', cleared.current_card, null);
equal('limpar preserva outras chaves', cleared.chave_extra, 'preservar');

nodeFs.writeFileSync(stateFile, JSON.stringify({ version: '1.0' }), 'utf8');
const blockedClearSnapshot = readState(stateFile).snapshot;
equal(
  'limpar bloqueado quando o state precisa de reparo',
  blockedClearSnapshot === null ? 'sem snapshot' : clearCurrentCard(stateFile, blockedClearSnapshot, stateContext).kind,
  'blocked',
);

nodeFs.writeFileSync(stateFile, JSON.stringify(fullState), 'utf8');
const activateSnapshot = readState(stateFile).snapshot;
equal(
  'ativar current_card',
  activateSnapshot === null
    ? 'sem snapshot'
    : activateCurrentCard(stateFile, activateSnapshot, stateContext, {
        name: 'novo card',
        path: 'C:/board/novo.md',
      }).kind,
  'ok',
);
const activated = JSON.parse(nodeFs.readFileSync(stateFile, 'utf8'));
equal('card ativo gravado', activated.current_card, {
  name: 'novo card',
  path: 'C:/board/novo.md',
});
equal('ativar preserva outras chaves', activated.chave_extra, 'preservar');

const staleActivationSnapshot = readState(stateFile).snapshot;
nodeFs.writeFileSync(stateFile, JSON.stringify({ ...activated, chave_extra: 'mudou' }), 'utf8');
const staleActivation =
  staleActivationSnapshot === null
    ? null
    : activateCurrentCard(stateFile, staleActivationSnapshot, stateContext, {
        name: 'outro card',
        path: 'C:/board/outro.md',
      });
check(
  'ativar aborta quando o arquivo muda entre leitura e escrita',
  staleActivation !== null && staleActivation.kind === 'blocked',
  JSON.stringify(staleActivation),
);
equal(
  'ativar abortado não regrava o card',
  JSON.parse(nodeFs.readFileSync(stateFile, 'utf8')).current_card.name,
  'novo card',
);

nodeFs.writeFileSync(stateFile, JSON.stringify({ version: '1.0' }), 'utf8');
const repairActivationSnapshot = readState(stateFile).snapshot;
equal(
  'ativar grava em state que precisa de reparo sem reescrever os outros campos',
  repairActivationSnapshot === null
    ? 'sem snapshot'
    : activateCurrentCard(stateFile, repairActivationSnapshot, stateContext, {
        name: 'x',
        path: 'C:/board/x.md',
      }).kind,
  'ok',
);
equal(
  'ativar não repara o state',
  JSON.parse(nodeFs.readFileSync(stateFile, 'utf8')).version,
  '1.0',
);

const newerState = JSON.stringify({ version: '2.5', current_card: { name: 'x', path: 'C:/board/x.md' } });
nodeFs.writeFileSync(stateFile, newerState, 'utf8');
const newerSnapshot = readState(stateFile).snapshot;
if (newerSnapshot === null) throw new Error('state de versão mais nova não foi lido');
equal('reparo bloqueado em versão mais nova', repairStateFile(stateFile, stateContext).kind, 'blocked');
equal('limpeza bloqueada em versão mais nova', clearCurrentCard(stateFile, newerSnapshot, stateContext).kind, 'blocked');
equal(
  'ativação bloqueada em versão mais nova',
  activateCurrentCard(stateFile, newerSnapshot, stateContext, { name: 'y', path: 'C:/board/y.md' }).kind,
  'blocked',
);
equal('arquivo de versão mais nova fica intocado', nodeFs.readFileSync(stateFile, 'utf8'), newerState);

nodeFs.rmSync(tempDir, { recursive: true, force: true });

const initDir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'aob-init-'));
const initFile = nodePath.join(initDir, '.agent_obsidian');
equal(
  'inicializa o state do projeto',
  initializeStateFile(initFile, stateContext, {
    name: 'card novo',
    path: 'C:/board/card novo.md',
  }).kind,
  'ok',
);
const initialized = JSON.parse(nodeFs.readFileSync(initFile, 'utf8'));
equal('state criado aponta o vault e já ativa o card', initialized, {
  version: '2.0',
  vault_path: VAULT,
  guidelines_path: guidelines,
  condensed_memory_path: memoryPath,
  current_card: { name: 'card novo', path: 'C:/board/card novo.md' },
});
equal(
  'não sobrescreve state existente',
  initializeStateFile(initFile, stateContext, { name: 'outro card', path: 'C:/board/outro.md' }).kind,
  'blocked',
);
equal(
  'state existente fica intocado',
  JSON.parse(nodeFs.readFileSync(initFile, 'utf8')).current_card.name,
  'card novo',
);
nodeFs.rmSync(initDir, { recursive: true, force: true });

const remotesDir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'aob-remote-'));
const projectWithGit = nodePath.join(remotesDir, 'projeto');
nodeFs.mkdirSync(nodePath.join(projectWithGit, '.git'), { recursive: true });
nodeFs.writeFileSync(
  nodePath.join(projectWithGit, '.git', 'config'),
  ['[core]', '\trepositoryformatversion = 0', '[remote "origin"]', '\turl = git@github.com:org/app.nome_estranho.git', '\tfetch = +refs/heads/*:refs/remotes/origin/*'].join('\n'),
  'utf8',
);
equal('remote do projeto vira slug normalizado', readRepoSlug(projectWithGit), 'github.com/org/app.nome_estranho');

const projectWithoutOrigin = nodePath.join(remotesDir, 'sem-origin');
nodeFs.mkdirSync(nodePath.join(projectWithoutOrigin, '.git'), { recursive: true });
nodeFs.writeFileSync(
  nodePath.join(projectWithoutOrigin, '.git', 'config'),
  ['[remote "upstream"]', '\turl = https://github.com/outra/repo.git'].join('\n'),
  'utf8',
);
const projectWithTwoRemotes = nodePath.join(remotesDir, 'dois-remotes');
nodeFs.mkdirSync(nodePath.join(projectWithTwoRemotes, '.git'), { recursive: true });
nodeFs.writeFileSync(
  nodePath.join(projectWithTwoRemotes, '.git', 'config'),
  ['[remote "upstream"]', '\turl = https://github.com/outra/repo.git', '[remote "origin"]', '\turl = https://github.com/org/repo.git'].join('\n'),
  'utf8',
);
equal('origin vence outro remote que vem antes', readRepoSlug(projectWithTwoRemotes), 'github.com/org/repo');
equal('remote sem origin usa o primeiro', readRepoSlug(projectWithoutOrigin), 'github.com/outra/repo');

const projectWithGitFile = nodePath.join(remotesDir, 'worktree');
const gitDirTarget = nodePath.join(remotesDir, 'gitdir-alvo');
nodeFs.mkdirSync(projectWithGitFile, { recursive: true });
nodeFs.mkdirSync(gitDirTarget, { recursive: true });
nodeFs.writeFileSync(
  nodePath.join(projectWithGitFile, '.git'),
  `gitdir: ${gitDirTarget}\n`,
  'utf8',
);
nodeFs.writeFileSync(
  nodePath.join(gitDirTarget, 'config'),
  ['[remote "origin"]', '\turl = git@github.com:org/worktree-repo.git'].join('\n'),
  'utf8',
);
equal('worktree usa o gitdir apontado', readRepoSlug(projectWithGitFile), 'github.com/org/worktree-repo');

equal(
  'projeto sem .git não tem remote',
  readRepoSlug(nodePath.join(remotesDir, 'inexistente')),
  null,
);

nodeFs.rmSync(remotesDir, { recursive: true, force: true });

const settingsHome = nodePath.resolve('/home/user');
const workspaceRoot = nodePath.join(settingsHome, 'workspace');
equal('adiciona pasta nova à lista', addUniquePath([], `  ${workspaceRoot}  `, settingsHome), [workspaceRoot]);
equal('ignora pasta repetida', addUniquePath([workspaceRoot], nodePath.join(workspaceRoot, '.'), settingsHome), null);
equal('ignora pasta repetida escrita com ~', addUniquePath(['~/workspace'], workspaceRoot, settingsHome), null);
equal('ignora caminho vazio', addUniquePath([workspaceRoot], '   ', settingsHome), null);
if (process.platform === 'win32') {
  equal('ignora pasta repetida com caixa diferente no Windows', addUniquePath(['C:\\Dev'], 'c:\\dev', settingsHome), null);
}


const filterCard = (name: string, repo: string | null, feature: string | null): BoardCard =>
  ({ basename: name, repo, feature }) as BoardCard;
const cardA = filterCard('a', 'github.com/org/alpha', 'login');
const cardB = filterCard('b', 'github.com/org/beta', 'login');
const cardC = filterCard('c', 'github.com/org/alpha', 'pagamento');
const cardSemFeature = filterCard('d', 'github.com/org/beta', null);
const cardSemProjeto = filterCard('e', null, null);
const allFilterCards = [cardA, cardB, cardC, cardSemFeature, cardSemProjeto];
const names = (cards: BoardCard[]): string => cards.map((card) => card.basename).join('');
const featureRule = (operator: FilterRule['operator'], values: string[] = []): FilterRule => ({
  field: 'feature',
  operator,
  values,
});

equal('Contém com um valor', names(allFilterCards.filter((card) => matchesRule(card, featureRule('contains', ['login'])))), 'ab');
equal(
  'Contém com vários valores casa qualquer um',
  names(allFilterCards.filter((card) => matchesRule(card, featureRule('contains', ['login', 'pagamento'])))),
  'abc',
);
equal(
  'Não contém mantém o card sem o campo',
  names(allFilterCards.filter((card) => matchesRule(card, featureRule('notContains', ['login'])))),
  'cde',
);
equal(
  'Não contém com vários valores exclui todos eles',
  names(allFilterCards.filter((card) => matchesRule(card, featureRule('notContains', ['login', 'pagamento'])))),
  'de',
);
equal('Está vazio pega só quem não tem o campo', names(allFilterCards.filter((card) => matchesRule(card, featureRule('isEmpty')))), 'de');
equal('Não está vazio pega só quem tem o campo', names(allFilterCards.filter((card) => matchesRule(card, featureRule('isNotEmpty')))), 'abc');
equal(
  'Está vazio ignora valores marcados',
  names(allFilterCards.filter((card) => matchesRule(card, featureRule('isEmpty', ['login'])))),
  'de',
);
equal('Contém sem valores não filtra', names(allFilterCards.filter((card) => matchesRule(card, featureRule('contains')))), 'abcde');

const combined = emptyFilterRules();
combined.project = { field: 'project', operator: 'contains', values: ['github.com/org/alpha'] };
combined.feature = featureRule('notContains', ['login']);
equal('regras de campos diferentes se compõem', names(applyFilterRules(allFilterCards, combined)), 'c');
equal('sem regras ativas nada é filtrado', names(applyFilterRules(allFilterCards, emptyFilterRules())), 'abcde');
equal('regra Está vazio conta como ativa', hasActiveRules({ ...emptyFilterRules(), feature: featureRule('isEmpty') }), true);
equal('regras vazias não contam como ativas', hasActiveRules(emptyFilterRules()), false);
equal('projeto Está vazio acha o card sem projeto', names(applyFilterRules(allFilterCards, { ...emptyFilterRules(), project: { field: 'project', operator: 'isEmpty', values: [] } })), 'e');

const ALPHA = 'github.com/org/alpha';
const BETA = 'github.com/org/beta';
const byProject = (operator: FilterRule['operator'], values: string[] = []): FilterRule => ({
  field: 'project',
  operator,
  values,
});
const withRules = (rules: Partial<FilterRules>): FilterRules => ({ ...emptyFilterRules(), ...rules });
const optionCard = (repo: string, feature: string | null, owner: string, workType: string): BoardCard =>
  ({ repo, feature, owner, workType, origin: null }) as BoardCard;
const optionCards = [
  optionCard(ALPHA, 'login', 'ana', 'implementation'),
  optionCard(ALPHA, 'pagamento', 'bia', 'report'),
  optionCard(BETA, 'login', 'bia', 'implementation'),
  optionCard(BETA, 'relatorio', 'bia', 'epic'),
  optionCard(BETA, null, 'caio', 'epic'),
];

equal('sem filtro ativo a lista de features fica completa', availableFieldValues(optionCards, emptyFilterRules(), 'feature'), ['login', 'pagamento', 'relatorio']);
equal('projeto marcado restringe as features', availableFieldValues(optionCards, withRules({ project: byProject('contains', [ALPHA]) }), 'feature'), ['login', 'pagamento']);
equal('feature marcada restringe os projetos', availableFieldValues(optionCards, withRules({ feature: featureRule('contains', ['relatorio']) }), 'project'), [BETA]);
equal('o próprio campo não se restringe', availableFieldValues(optionCards, withRules({ project: byProject('contains', [ALPHA]) }), 'project'), [ALPHA, BETA]);
equal(
  'filtros de dois campos restringem juntos um terceiro',
  availableFieldValues(
    optionCards,
    withRules({ project: byProject('contains', [BETA]), owner: { field: 'owner', operator: 'contains', values: ['bia'] } }),
    'feature',
  ),
  ['login', 'relatorio'],
);
equal(
  'valor marcado que não combina mais continua na lista',
  availableFieldValues(optionCards, withRules({ project: byProject('contains', [ALPHA]), feature: featureRule('contains', ['relatorio']) }), 'feature'),
  ['login', 'pagamento', 'relatorio'],
);
equal('sem outro filtro ativo os valores fixos aparecem', availableFieldValues(optionCards, emptyFilterRules(), 'workType', ['experiment']), ['epic', 'experiment', 'implementation', 'report']);
equal('com outro filtro ativo só os tipos com card aparecem', availableFieldValues(optionCards, withRules({ project: byProject('contains', [ALPHA]) }), 'workType', ['experiment']), ['implementation', 'report']);

equal('marcar valor acrescenta', toggleRuleValue(featureRule('contains', ['login']), 'pagamento').values, ['login', 'pagamento']);
equal('marcar de novo remove', toggleRuleValue(featureRule('contains', ['login']), 'login').values, []);
equal('trocar operador preserva os valores', setRuleOperator(featureRule('contains', ['login']), 'notContains').values, ['login']);

const persisted = parseFilterRules(JSON.parse(JSON.stringify(combined)));
equal('regras salvas voltam iguais', persisted, combined);
equal('dado corrompido volta ao padrão', parseFilterRules('lixo'), emptyFilterRules());
equal(
  'operador inválido cai em Contém',
  parseFilterRules({ feature: { operator: 'igual', values: ['x'] } }).feature,
  featureRule('contains', ['x']),
);
equal(
  'valores inválidos e repetidos são descartados',
  parseFilterRules({ feature: { operator: 'contains', values: ['x', 3, 'x', null] } }).feature.values,
  ['x'],
);
equal(
  'campo desconhecido é ignorado',
  parseFilterRules({ prioridade: { operator: 'contains', values: ['x'] } }),
  emptyFilterRules(),
);
equal(
  'data.json só com projeto e feature ganha tipo e owner vazios',
  parseFilterRules({ project: { operator: 'contains', values: ['a'] }, feature: { operator: 'isEmpty', values: [] } }),
  {
    ...emptyFilterRules(),
    project: { field: 'project', operator: 'contains', values: ['a'] },
    feature: { field: 'feature', operator: 'isEmpty', values: [] },
  },
);
equal('tipo antigo vira regra Contém', parseFilterRules({ workType: 'report' }).workType, {
  field: 'workType',
  operator: 'contains',
  values: ['report'],
});
equal('owner antigo "sem owner" vira Está vazio', parseFilterRules({ owner: '__none__' }).owner, {
  field: 'owner',
  operator: 'isEmpty',
  values: [],
});
equal('tipo antigo "todos" vira regra inativa', parseFilterRules({ workType: '' }).workType, emptyFilterRules().workType);
equal('legacyRule apara espaços', legacyRule('owner', '  bia ').values, ['bia']);
equal('regras de tipo e owner sobrevivem ao salvar', parseFilterRules(JSON.parse(JSON.stringify({
  ...emptyFilterRules(),
  workType: { field: 'workType', operator: 'notContains', values: ['epic'] },
  owner: { field: 'owner', operator: 'isNotEmpty', values: [] },
}))).owner.operator, 'isNotEmpty');

const typedCard = (name: string, workType: string, owner: string | null): BoardCard =>
  ({ basename: name, repo: null, feature: null, workType, owner }) as BoardCard;
const typedCards = [typedCard('a', 'implementation', 'ana'), typedCard('b', 'report', null), typedCard('c', 'epic', 'bia')];
equal('tipo Contém filtra pelo work_type', names(applyFilterRules(typedCards, { ...emptyFilterRules(), workType: { field: 'workType', operator: 'contains', values: ['report', 'epic'] } })), 'bc');
equal('owner Está vazio acha o card sem owner', names(applyFilterRules(typedCards, { ...emptyFilterRules(), owner: { field: 'owner', operator: 'isEmpty', values: [] } })), 'b');

const projectRule = (operator: FilterRule['operator'], values: string[] = []): FilterRule => ({ field: 'project', operator, values });
equal('resumo inativo mostra só o nome do campo', ruleSummary(projectRule('contains')), 'Projeto');
equal('resumo com um valor mostra o valor', ruleSummary(projectRule('contains', ['agent_obsidian'])), 'Projeto: agent_obsidian');
equal('resumo usa o rótulo do valor', ruleSummary(projectRule('contains', ['github.com/org/alpha']), () => 'alpha'), 'Projeto: alpha');
equal('resumo com vários valores conta os selecionados', ruleSummary(projectRule('contains', ['a', 'b'])), 'Projeto: 2 selecionados');
equal('resumo de Não contém com um valor', ruleSummary(projectRule('notContains', ['a'])), 'Projeto: exceto a');
equal('resumo de Não contém com vários valores', ruleSummary(projectRule('notContains', ['a', 'b', 'c'])), 'Projeto: exceto 3 selecionados');
equal('resumo de Está vazio', ruleSummary(projectRule('isEmpty', ['a'])), 'Projeto: está vazio');
equal('resumo de Não está vazio', ruleSummary(projectRule('isNotEmpty')), 'Projeto: não está vazio');

// --- origem da ideia (origin:) ---
equal('origin ausente é sem origem', normalizeOrigin(undefined), { value: null, invalid: false });
equal('origin vazio é sem origem', normalizeOrigin('  '), { value: null, invalid: false });
equal('origin user é válido', normalizeOrigin('user'), { value: 'user', invalid: false });
equal('origin ai é válido', normalizeOrigin('ai'), { value: 'ai', invalid: false });
equal('origin fora de user|ai é inválido', normalizeOrigin('robot'), { value: 'robot', invalid: true });
check('origin válido não gera issue', !validateCard(baseCard).some((issue) => issue.code === 'invalid-origin'));
check(
  'origin inválido é erro',
  validateCard({ ...baseCard, origin: 'robot', originInvalid: true }).some(
    (issue) => issue.code === 'invalid-origin' && issue.severity === 'error',
  ),
);
equal('rótulo de user', originLabel('user'), 'Pessoa');
equal('rótulo de ai', originLabel('ai'), 'IA');
equal('rótulo de vazio', originLabel(null), 'sem origem');
equal('rótulo de inválido mostra o valor', originLabel('robot'), 'robot');
check('selo só para ai', showsOriginBadge('ai', false));
check('user não ganha selo', !showsOriginBadge('user', false));
check('origem inválida ganha selo de aviso', showsOriginBadge('robot', true));

const originCard = (name: string, origin: string | null): BoardCard =>
  ({ basename: name, repo: null, feature: null, workType: 'implementation', owner: null, origin }) as BoardCard;
const originCards = [originCard('a', 'user'), originCard('b', 'ai'), originCard('c', null), originCard('d', 'robot')];
const originRule = (operator: FilterRule['operator'], values: string[] = []): FilterRules => ({
  ...emptyFilterRules(),
  origin: { field: 'origin', operator, values },
});
equal('origem Contém ai acha só a ideia da IA', names(applyFilterRules(originCards, originRule('contains', ['ai']))), 'b');
equal('resumo de origem vazia', ruleSummary({ field: 'origin', operator: 'isEmpty', values: [] }), 'Origem: sem origem');

const originTemplate = templateText.replace('completed:', 'completed:\nowner:\norigin:');
const filledOrigin = fillCardTemplate(originTemplate, {
  repo: '',
  branch: '',
  status: 'Not Started',
  feature: '',
  created: '2026-10-30',
  owner: 'leandrohorizon',
  origin: 'user',
});
check('modal grava origin: user quando o template tem a chave', filledOrigin.includes('\norigin: user\n'));

const popoverOptions = [
  { value: 'github.com/org/agent_obsidian', label: 'agent_obsidian' },
  { value: 'github.com/org/coffer', label: 'coffer' },
  { value: 'notificação', label: 'notificação' },
];
equal('busca vazia mostra tudo', searchOptions(popoverOptions, '  ').length, 3);
equal('busca ignora maiúsculas', searchOptions(popoverOptions, 'COF').map((option) => option.label), ['coffer']);
equal('busca ignora acentos', searchOptions(popoverOptions, 'notificacao').map((option) => option.label), ['notificação']);
equal('busca também casa o valor completo', searchOptions(popoverOptions, 'org/agent').map((option) => option.label), ['agent_obsidian']);
equal('busca sem correspondência fica vazia', searchOptions(popoverOptions, 'zzz'), []);

equal('todos os estados marcados', statesSummary(6, 6), 'Estados: todos');
equal('parte dos estados marcados', statesSummary(6, 3), 'Estados: 3 de 6');
equal('nenhum estado marcado', statesSummary(6, 0), 'Estados: nenhum');


equal('nenhum estado marcado avisa mesmo com cards', emptyResultKind(0, 5), 'no-states');
equal('busca sem resultado mostra o aviso de nenhum card', emptyResultKind(3, 0), 'no-match');
equal('resultado com cards não mostra aviso', emptyResultKind(3, 2), null);
check('mensagem de busca sem resultado diz nenhum card encontrado', EMPTY_RESULT_MESSAGES['no-match'].includes('nenhum card encontrado'));
check('mensagem de nenhum estado continua a decisão registrada', EMPTY_RESULT_MESSAGES['no-states'].startsWith('nenhum estado selecionado'));
const allStatesList = ['0.backlog', '1.not_started', '2.in_progress'] as const;
equal('colunas seguem a ordem do board, não a do clique', shownStates(allStatesList, new Set(['2.in_progress', '0.backlog'])), ['0.backlog', '2.in_progress']);

check('todo estado do board tem rótulo legível', CARD_STATES.every((state) => STATE_LABELS[state] !== undefined && STATE_LABELS[state] !== state));
check('rótulos de estado são distintos', new Set(CARD_STATES.map(stateLabel)).size === CARD_STATES.length);
equal('rótulo de 2.in_progress', stateLabel('2.in_progress'), 'Em andamento');
equal('rótulo com a pasta ao lado', stateWithFolder('3.in_review'), 'Em revisão (3.in_review)');
equal('valor de data válido vira dd/mm/aaaa', formatDateBr(parseDateValue('2026-01-31')), '31/01/2026');
equal('valor de data vazio vira texto vazio', formatDateBr(parseDateValue(null)), '');
{
  const mixed = [
    { code: 'a', severity: 'warning' as const, message: 'primeiro aviso' },
    { code: 'b', severity: 'error' as const, message: 'um erro' },
    { code: 'c', severity: 'warning' as const, message: 'segundo aviso' },
  ];
  equal('dica do aviso lista só os avisos com o motivo', issuesHint(mixed, 'warning'), 'primeiro aviso\nsegundo aviso');
  equal('dica da validação lista só os erros', issuesHint(mixed, 'error'), 'um erro');
  equal('sem problemas a dica é vazia', issuesHint([], 'warning'), '');
}

{
  const stylesheet = nodeFs.readFileSync(nodePath.join(__dirname, '..', '..', 'styles.css'), 'utf-8');
  const colors = WORK_TYPES.map((type) => WORK_TYPE_COLORS[type]);
  check('cada work_type tem cor própria', new Set(colors).size === WORK_TYPES.length, colors.join(','));
  for (const type of WORK_TYPES) {
    check(`estilo do badge de ${type} existe`, stylesheet.includes(`.aob-badge.is-type-${type} {`));
    check(`estilo de ${type} usa variável de cor do tema`, stylesheet.includes(`var(--color-${WORK_TYPE_COLORS[type]})`));
    check(`badge de ${type} recebe a classe do tipo`, workTypeBadgeClass(type).includes(`is-type-${type}`));
  }
  check('work_type desconhecido fica sem cor de tipo', !workTypeBadgeClass('outro').includes('is-type-'));
  check('implementation (padrão) não mostra badge', !showsWorkTypeBadge('implementation', false));
  check('epic mostra badge', showsWorkTypeBadge('epic', false));
  check('work_type inválido mostra badge de aviso', showsWorkTypeBadge('outro', true));
}

{
  const stylesheet = nodeFs.readFileSync(nodePath.join(__dirname, '..', '..', 'styles.css'), 'utf-8');
  const jargon = /current_card|\.agent_obsidian\b.*(atômica|backup)|[A-Za-z]:[\\/]/;
  const dialogs = [
    replaceActiveCardDialog('Card novo', 'meu-app', 'Card velho'),
    prepareProjectDialog('Card novo', 'meu-app'),
    clearActiveCardDialog('meu-app', 'Card velho'),
  ];

  check('botão de copiar diz onde colar', copyButtonLabel('Trabalhar').includes('colar no agente'));
  check('botão de copiar mantém o nome da ação', copyButtonLabel('Trabalhar').endsWith('Trabalhar'));
  check('retorno ao copiar diz "Copiado"', COPIED_LABEL.startsWith('Copiado'));
  check('retorno ao copiar diz o próximo passo', COPIED_LABEL.includes('cole'));
  check('cópia do PR não fala em agente', !/agente/i.test(`${COPY_PR_LABEL} ${PR_COPIED_LABEL}`));
  check('barra de ações da nota tem estilo próprio', stylesheet.includes('.aob-note-bar {'));
  for (const dialog of dialogs) {
    check(`diálogo "${dialog.title}" sem jargão nem caminho`, !jargon.test(`${dialog.title} ${dialog.body}`), dialog.body);
  }
  check('troca de card cita o card atual e o novo', dialogs[0].body.includes('Card velho') && dialogs[0].body.includes('Card novo'));
  check('troca de card diz que nada é apagado', dialogs[0].body.includes('Nenhum card é apagado'));
  check('preparar projeto explica o que será criado', dialogs[1].body.includes('arquivo de configuração'));
  check('preparar projeto não mostra caminho', !dialogs[1].body.includes('/') && !dialogs[1].body.includes('\\'));
  check('limpar diz que o card não é apagado', dialogs[2].body.includes('não é apagado'));
  check('limpar sem nome usa texto neutro', clearActiveCardDialog('meu-app', null).body.includes('(sem nome)'));
  check('ação destrutiva fica em área separada', stylesheet.includes('.aob-danger-zone {'));
  check('botão destrutivo tem estilo de perigo', stylesheet.includes('.aob-button.is-danger {'));
}

{
  const T = projectTexts;
  const technical = /\.agent_obsidian|current_card|\bstate\b|\bpath\b|v\d+\.\d|[A-Za-z]:[\\/]|\/home\//i;
  const verdicts: projectTexts.ConfigVerdict[] = ['ok', 'repair', 'blocked', 'missing'];

  equal('selo OK', T.configLabel('ok'), 'OK');
  equal('selo de reparo', T.configLabel('repair'), 'Precisa corrigir');
  equal('selo de bloqueio', T.configLabel('blocked'), 'Precisa corrigir');
  equal('selo sem configuração', T.configLabel('missing'), 'Sem configuração');
  check('coluna chama-se Configuração', T.PROJECT_COLUMNS.includes('Configuração'));
  check('colunas sem jargão', !technical.test(T.PROJECT_COLUMNS.join(' ')));
  check('título e abertura sem jargão', !technical.test(`${T.PROJECTS_TITLE} ${T.PROJECTS_INTRO}`));
  for (const verdict of verdicts) {
    const text = `${T.configLabel(verdict)} ${T.configMessage(verdict, ['condensed_memory_path', 'version', 'remove x'])}`;
    check(`selo e mensagem de ${verdict} sem jargão`, !technical.test(text), text);
  }
  check(
    'mensagem de reparo lista o que corrigir em palavras comuns',
    T.configMessage('repair', ['guidelines_path', 'version']).includes('o caminho das diretrizes'),
  );
  check('nomes técnicos só na dica', T.configTooltip('2.0', 'x').includes('.agent_obsidian') && T.configTooltip('2.0', 'x').includes('2.0'));
  const cardProblems = {
    not_found: 'O card não existe mais.',
    not_markdown: 'O arquivo do card não é uma nota.',
    outside_board: 'O card está fora do quadro do vault deste projeto.',
    outside_state_folder: 'O card não está em nenhuma coluna do quadro.',
    'unknown_state:x': 'O card está numa coluna que o quadro não conhece.',
  };
  for (const [code, text] of Object.entries(cardProblems)) equal(`problema do card ${code}`, T.cardProblemText(code), text);
  check('avisos do índice sem jargão', !/index_projects|índice/.test(T.indexDiscardedText(3)));
  check('erro de descoberta sem caminho cru', !technical.test(T.discoveryErrorText('root', 'não existe')));
  check('ajuda de cada ação é uma frase curta', [T.OPEN_CARD_HELP, T.OPEN_FOLDER_HELP, T.FIX_CONFIG_HELP, T.CLEAR_CARD_HELP].every((help) => help.length < 110 && !technical.test(help)));
  const fix = T.fixConfigDialog('meu-app', ['condensed_memory_path']);
  check('confirmação diz o que muda', fix.body.includes('o caminho da memória do projeto'));
  check('confirmação diz que os cards não mudam', fix.body.includes('não mudam'));
  check('confirmação sem jargão', !technical.test(`${fix.title} ${fix.body}`));
  equal(
    'retorno de correção diz o que aconteceu em cada caso',
    (['repaired', 'unchanged', 'blocked'] as const).map((kind) => T.fixConfigOutcomeText(kind, 'motivo')),
    ['Configuração corrigida.', 'A configuração já estava em ordem.', 'Não foi possível corrigir a configuração (motivo).'],
  );

  const statuses = [{ verdict: 'ok' }, { verdict: 'missing' }, { verdict: 'repair' }, { verdict: 'missing' }] as Array<{ verdict: projectTexts.ConfigVerdict }>;
  equal('projetos sem configuração escondidos por padrão', T.visibleProjects(statuses, false).length, 2);
  equal('mostrar todos devolve todos', T.visibleProjects(statuses, true).length, 4);
  equal('resumo conta só os visíveis', T.projectsSummary(4, 2, false, true, 0), '2 projeto(s)');
  equal('resumo com tudo visível', T.projectsSummary(4, 2, true, true, 0), '4 projeto(s)');
  equal('botão mostra a contagem escondida', T.toggleUnconfiguredLabel(2, false), 'Mostrar projetos sem configuração (2)');
  equal('botão para esconder de volta', T.toggleUnconfiguredLabel(2, true), 'Esconder projetos sem configuração');

  const memoryDir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'aob-repair-'));
  const projectDir = nodePath.join(memoryDir, 'NotificationListener');
  nodeFs.mkdirSync(projectDir);
  const entry = { key: 'k', path: projectDir, name: 'notification_listener', source: 'index' as const };
  equal('projeto manual usa o nome da pasta', memoryProjectName({ ...entry, source: 'manual' as const }), 'notificationlistener');
  const target = nodePath.join(projectDir, '.agent_obsidian');
  nodeFs.writeFileSync(target, JSON.stringify({ version: '1.0', vault_path: VAULT }));
  repairStateFile(target, { vaultPath: VAULT, projectName: memoryProjectName(entry) });
  const fixed = JSON.parse(nodeFs.readFileSync(target, 'utf-8')) as { condensed_memory_path: string };
  equal(
    'reparo aponta a memória pelo nome do índice',
    fixed.condensed_memory_path,
    nodePath.join(VAULT, 'condensed memory', 'projects', 'notification_listener.md'),
  );
  nodeFs.rmSync(memoryDir, { recursive: true, force: true });
}

{
  const nothingExists = (): boolean => false;
  const planKind = (path: string): string => planMove(path, '0.backlog', '4.done', nothingExists).kind;
  equal('caminho fora do board não move', planKind('notas/0.backlog/Card.md'), 'invalid');
  equal('pasta de estado desconhecida não move', planKind('board/9.outro/Card.md'), 'invalid');
  equal('profundidade além da subpasta não move', planKind('board/0.backlog/a/b/Card.md'), 'invalid');

  equal(
    'plano de movimento com subpasta',
    planMove('board/1.not_started/proj/Card.md', '1.not_started', '3.in_review', nothingExists),
    { kind: 'move', targetPath: 'board/3.in_review/proj/Card.md', targetFolder: 'board/3.in_review/proj', flow: true },
  );
  equal(
    'arquivar não é movimento de fluxo',
    planMove('board/2.in_progress/Card.md', '2.in_progress', '5.archived', nothingExists),
    { kind: 'move', targetPath: 'board/5.archived/Card.md', targetFolder: 'board/5.archived', flow: false },
  );
  equal('mesma coluna não faz nada', planMove('board/0.backlog/Card.md', '0.backlog', '0.backlog', nothingExists).kind, 'same');
  equal(
    'conflito de nome no destino é recusado',
    planMove('board/0.backlog/proj/Card.md', '0.backlog', '1.not_started', (path) => path === 'board/1.not_started/proj/Card.md'),
    { kind: 'conflict', targetPath: 'board/1.not_started/proj/Card.md' },
  );
  equal(
    'fluxo: só em andamento, em revisão e concluído',
    CARD_STATES.filter((state) => isFlowState(state)),
    ['2.in_progress', '3.in_review', '4.done'],
  );

  const started: Record<string, unknown> = { status: ['Not Started'], started: null, reviewed: '' };
  applyMoveFrontmatter(started, '2.in_progress', '2026-12-15');
  equal('status do destino em lista', started.status, ['In Progress']);
  equal('data de início preenchida quando vazia', started.started, '2026-12-15');
  equal('outras datas intocadas', started.reviewed, '');

  const reviewed: Record<string, unknown> = { status: 'In Progress', reviewed: '2026-01-02' };
  applyMoveFrontmatter(reviewed, '3.in_review', '2026-12-15');
  equal('data existente é preservada', reviewed.reviewed, '2026-01-02');
  equal('status de revisão', reviewed.status, ['In Review']);

  const completed: Record<string, unknown> = {};
  applyMoveFrontmatter(completed, '4.done', '2026-12-15');
  equal('data de conclusão criada', completed.completed, '2026-12-15');

  const archived: Record<string, unknown> = { status: ['Done'] };
  applyMoveFrontmatter(archived, '0.backlog', '2026-12-15');
  equal('backlog volta a Not Started sem data', archived, { status: ['Not Started'] });

  equal('comando de iniciar', flowCommand('2.in_progress', 'C:/v/board/1.not_started/Card.md'), '/start-card "C:/v/board/1.not_started/Card.md"');
  equal('comando de revisão', flowCommand('3.in_review', '/v/Card.md'), '/review-card "/v/Card.md"');
  equal('comando de concluir', flowCommand('4.done', '/v/Card.md'), '/complete-card "/v/Card.md"');
  equal('sem comando fora do fluxo', flowCommand('5.archived', '/v/Card.md'), null);

  const reviewDialog = flowMoveDialog('Card', '3.in_review');
  check('aviso usa o rótulo legível', reviewDialog.title.includes('Em revisão'), reviewDialog.title);
  check('aviso explica o PR que não será aberto', reviewDialog.body.includes('PR'), reviewDialog.body);
  equal('botões do aviso', [reviewDialog.confirmLabel, reviewDialog.copyLabel], ['Mover mesmo assim', 'Copiar o comando']);
  check('conflito diz o estado', moveConflictMessage('Card', '4.done').includes('Concluído'));
}

{
  const relocateDir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'aob-move-'));
  const target = nodePath.join(relocateDir, '.agent_obsidian');
  const oldPath = nodePath.join(relocateDir, 'board', '1.not_started', 'proj', 'Card.md');
  const newPath = nodePath.join(relocateDir, 'board', '2.in_progress', 'proj', 'Card.md');
  nodeFs.writeFileSync(
    target,
    JSON.stringify({ version: '2.0', current_card: { name: 'Card', path: oldPath }, chave_extra: 'preservar' }),
  );

  equal('regrava o caminho do card ativo', relocateCurrentCard(target, oldPath, newPath).kind, 'ok');
  const relocated = JSON.parse(nodeFs.readFileSync(target, 'utf8'));
  equal('card ativo aponta o caminho novo', relocated.current_card, { name: 'Card', path: newPath });
  equal('regravar preserva outras chaves', relocated.chave_extra, 'preservar');

  equal(
    'recusa quando o card ativo já é outro',
    relocateCurrentCard(target, oldPath, nodePath.join(relocateDir, 'x.md')).kind,
    'blocked',
  );
  equal('recusa não altera o state', JSON.parse(nodeFs.readFileSync(target, 'utf8')).current_card.path, newPath);

  nodeFs.writeFileSync(target, '{ quebrado');
  equal('state inválido não é regravado', relocateCurrentCard(target, newPath, oldPath).kind, 'blocked');
  nodeFs.rmSync(target);
  equal('state ausente avisa', relocateCurrentCard(target, newPath, oldPath).kind, 'blocked');
  nodeFs.rmSync(relocateDir, { recursive: true, force: true });
}

{
  const base: CardActionsInput = {
    cardName: 'Card x',
    state: '2.in_progress',
    hasRepo: true,
    activationBlocker: null,
    prUrl: null,
    copies: [{ label: 'Trabalhar no card', text: '/work-on-card "x"' }],
  };

  equal(
    'mover oferece os outros estados, sem o atual',
    cardActions(base).moveTargets,
    ['0.backlog', '1.not_started', '3.in_review', '4.done', '5.archived'],
  );
  equal('card com repo e sem bloqueio pode ativar', cardActions(base).activation, { enabled: true, blocker: null });
  equal(
    'card com bloqueio mostra ativar desabilitado com o motivo',
    cardActions({ ...base, activationBlocker: 'este card já é o ativo do projeto' }).activation,
    { enabled: false, blocker: 'este card já é o ativo do projeto' },
  );
  equal('card sem PR não oferece copiar o PR', cardActions(base).prCopyText, null);
  equal(
    'card com PR copia o nome e o link',
    cardActions({ ...base, prUrl: 'https://github.com/o/r/pull/7' }).prCopyText,
    'Card x -> https://github.com/o/r/pull/7',
  );
  equal('card sem repo não oferece ativar', cardActions({ ...base, hasRepo: false }).activation, null);

  check('nota direto na pasta de estado é card', isCardNotePath('board/2.in_progress/Card.md'));
  check('nota na subpasta de projeto é card', isCardNotePath('board/1.not_started/proj/Card.md'));
  check('nota fora do board não é card', !isCardNotePath('condensed memory/features/x.md'));
  check('pasta que não é estado não é card', !isCardNotePath('board/rascunhos/Card.md'));
  check('nota funda demais não é card', !isCardNotePath('board/2.in_progress/a/b/Card.md'));
  check('arquivo que não é markdown não é card', !isCardNotePath('board/2.in_progress/imagem.png'));

  equal('progresso conta as tarefas feitas', taskProgressLabel(2, 5), '3 de 5 tarefas feitas');
  equal('card sem tarefas não mostra progresso', taskProgressLabel(0, 0), null);
}

{
  const WRITE_OPERATIONS = ['openSync', 'writeFileSync', 'fsyncSync', 'closeSync', 'renameSync', 'unlinkSync'] as const;
  type FaultMode = 'erro' | 'morte';
  type FileOperation = (...args: unknown[]) => unknown;
  const liveFs = require('fs') as Record<string, FileOperation>;

  const runWithFault = (faultAt: number, mode: FaultMode, action: () => string): { result: string; reached: boolean } => {
    const originals = WRITE_OPERATIONS.map((name) => [name, liveFs[name]] as const);
    const openHandles = new Set<number>();
    let calls = 0;
    let dead = false;
    for (const [name, original] of originals) {
      liveFs[name] = (...args) => {
        if (dead) throw new Error('processo morto');
        calls += 1;
        if (calls !== faultAt) {
          const outcome = original(...args);
          if (name === 'openSync') openHandles.add(outcome as number);
          if (name === 'closeSync') openHandles.delete(args[0] as number);
          return outcome;
        }
        if (name === 'writeFileSync') original(args[0], String(args[1]).slice(0, 20), args[2]);
        dead = mode === 'morte';
        throw Object.assign(new Error('disco cheio'), { code: 'ENOSPC' });
      };
    }
    try {
      return { result: action(), reached: calls >= faultAt };
    } catch {
      return { result: 'exceção', reached: calls >= faultAt };
    } finally {
      for (const [name, original] of originals) liveFs[name] = original;
      for (const handle of openHandles) nodeFs.closeSync(handle);
    }
  };

  const context = { vaultPath: VAULT, projectName: 'proj' };
  const activeCard = { name: 'atual', path: nodePath.join(VAULT, 'atual.md') };
  const nextCard = { name: 'novo', path: nodePath.join(VAULT, 'novo.md') };
  const healthy = { ...JSON.parse(STATE_OK), current_card: activeCard, chave_extra: 'preservar' };
  const outdated = { version: '1.0', current_card: activeCard, chave_extra: 'preservar' };
  const withSnapshot = (file: string, action: (snapshot: NonNullable<ReturnType<typeof readState>['snapshot']>) => string): string => {
    const { snapshot } = readState(file);
    return snapshot === null ? 'sem snapshot' : action(snapshot);
  };
  const flows: Array<{ name: string; initial: object | null; run: (file: string) => string }> = [
    { name: 'criar', initial: null, run: (file) => initializeStateFile(file, context, nextCard).kind },
    { name: 'reparar', initial: outdated, run: (file) => repairStateFile(file, context).kind },
    { name: 'limpar', initial: healthy, run: (file) => withSnapshot(file, (snapshot) => clearCurrentCard(file, snapshot, context).kind) },
    { name: 'ativar', initial: healthy, run: (file) => withSnapshot(file, (snapshot) => activateCurrentCard(file, snapshot, context, nextCard).kind) },
    { name: 'mover', initial: healthy, run: (file) => relocateCurrentCard(file, activeCard.path, nextCard.path).kind },
  ];

  const problemsAfterFault = (flow: (typeof flows)[number], mode: FaultMode, faultAt: number, leftover: boolean): string[] | null => {
    const directory = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'aob-fault-'));
    const file = nodePath.join(directory, '.agent_obsidian');
    try {
      if (flow.initial !== null) nodeFs.writeFileSync(file, JSON.stringify(flow.initial));
      if (leftover) nodeFs.writeFileSync(`${file}.tmp`, '{ lixo');

      const { result, reached } = runWithFault(faultAt, mode, () => flow.run(file));
      if (!reached) return null;

      const problems: string[] = [];
      const intact = !nodeFs.existsSync(file) ? flow.initial === null : parsesAsObject(file);
      if (!intact) problems.push('state cortado ou perdido');
      if (mode === 'erro' && result !== 'blocked') problems.push(`falha apareceu como "${result}"`);
      const retry = flow.run(file);
      if (retry !== 'ok' && retry !== 'repaired') problems.push(`nova tentativa ficou "${retry}"`);
      if (!parsesAsObject(file)) problems.push('state inválido depois da nova tentativa');
      else if (flow.initial !== null && JSON.parse(nodeFs.readFileSync(file, 'utf8')).chave_extra !== 'preservar') {
        problems.push('campo do usuário perdido');
      }
      return problems.map((problem) => `operação ${faultAt}: ${problem}`);
    } finally {
      nodeFs.rmSync(directory, { recursive: true, force: true });
    }
  };
  const parsesAsObject = (file: string): boolean => {
    try {
      return typeof JSON.parse(nodeFs.readFileSync(file, 'utf8')) === 'object';
    } catch {
      return false;
    }
  };

  const OPERATIONS_PER_WRITE = 5;
  for (const flow of flows) {
    for (const mode of ['erro', 'morte'] as const) {
      for (const leftover of [false, true]) {
        const problems: string[] = [];
        let reachedOperations = 0;
        for (let faultAt = 1; ; faultAt += 1) {
          const found = problemsAfterFault(flow, mode, faultAt, leftover);
          if (found === null) break;
          reachedOperations += 1;
          problems.push(...found);
        }
        const scenario = `${flow.name}: ${mode} em cada operação${leftover ? ', com resto de execução anterior' : ''}`;
        check(scenario, problems.length === 0 && reachedOperations === OPERATIONS_PER_WRITE, `${reachedOperations} operações; ${problems.join('; ')}`);
      }
    }
  }
}

const total = passed + failures.length;
if (failures.length > 0) {
  console.error(`\n${failures.length} de ${total} verificações falharam:\n`);
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}

console.log(`\n${passed}/${total} verificações passaram.`);
