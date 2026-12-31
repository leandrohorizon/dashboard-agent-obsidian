import {
  ItemView,
  Menu,
  Modal,
  Notice,
  Platform,
  TFile,
  setIcon,
  type App,
  type WorkspaceLeaf,
} from 'obsidian';
import * as fs from 'fs';
import * as os from 'os';
import * as nodePath from 'path';

import {
  CARD_STATES,
  DATE_FIELDS,
  type BoardCard,
  type CardState,
  type DateField,
} from '../shared/types';
import { formatDateBr, formatIsoAsBr, isOnOrAfter, parseDateValue, sortWithEmptyLast } from '../shared/dates';
import { ORIGIN_VALUES, originLabel, showsOriginBadge } from '../shared/cardMeta';
import { showsWorkTypeBadge, workTypeBadgeClass } from '../shared/workTypes';
import {
  ACTIVE_BADGE_HINT,
  issuesHint,
  stateHint,
  stateLabel,
  stateWithFolder,
} from '../shared/labels';
import {
  ACTIVATE_BUTTON,
  CARD_FILE_MISSING,
  CARD_MENU_LABEL,
  CLEAR_ACTIVE_CARD_BUTTON,
  COPIED_LABEL,
  COPY_MENU_BUTTON,
  COPY_PR_LABEL,
  COPY_SECTION_HINT,
  MOVE_MENU_BUTTON,
  OPEN_BESIDE_LABEL,
  OPEN_PR_LABEL,
  PR_COPIED_LABEL,
  activeCardPathKeptMessage,
  clearActiveCardDialog,
  copyButtonLabel,
  flowMoveDialog,
  moveConflictMessage,
  moveDoneMessage,
  moveFailedMessage,
  prepareProjectDialog,
  replaceActiveCardDialog,
  statusNotUpdatedMessage,
  type DialogText,
  type FlowMoveDialogText,
} from '../shared/dialogTexts';
import { applyMoveFrontmatter, flowCommand, planMove } from '../shared/cardMove';
import { cardActions, taskProgressLabel, type ActivationChoice, type CardActions } from '../shared/cardActions';
import {
  FIELD_LABELS,
  FILTER_FIELDS,
  FILTER_OPERATORS,
  EMPTY_RESULT_MESSAGES,
  OPERATOR_LABELS,
  applyFilterRules,
  availableFieldValues,
  emptyFilterRules,
  emptyResultKind,
  hasActiveRules,
  isRuleActive,
  ruleSummary,
  searchOptions,
  shownStates,
  statesSummary,
  operatorNeedsValues,
  setRuleOperator,
  toggleRuleValue,
  type FilterField,
  type FilterOperator,
  type FilterOption,
  type FilterRule,
} from '../shared/filters';
import { isDivergent } from '../shared/status';
import { highestSeverity, validateCard } from '../shared/validation';
import { actionsForCard, substitutePlaceholders, withoutPullRequestCopy, type CopyAction } from '../shared/actions';
import {
  BOARD_FOLDER,
  cardByPath,
  scanBoard,
  type BoardScan,
} from '../board/index';
import { discoverProjects, memoryProjectName, type FsProbe, type ProjectEntry, type RegistryResult } from '../projects/registry';
import { projectIndexPath, readProjectIndex, registryFromIndex, type ProjectIndex } from '../projects/projectIndex';
import { readRepoSlug } from '../projects/remotes';
import {
  CLEAR_CARD_HELP,
  DISCOVERY_ERRORS_TITLE,
  FIX_CONFIG_BUTTON,
  FIX_CONFIG_HELP,
  NO_ACTIVE_CARD,
  NO_PROJECTS_TEXT,
  OPEN_CARD_BUTTON,
  OPEN_CARD_HELP,
  OPEN_FOLDER_BUTTON,
  OPEN_FOLDER_HELP,
  PROJECTS_INTRO,
  PROJECTS_TITLE,
  PROJECT_COLUMNS,
  cardProblemText,
  clearOutcomeText,
  configLabel,
  configMessage,
  configTooltip,
  discoveryErrorText,
  duplicatesText,
  fixConfigDialog,
  fixConfigOutcomeText,
  indexDiscardedText,
  projectsSummary,
  toggleUnconfiguredLabel,
  visibleProjects,
} from '../shared/projectTexts';
import { expandHome, isPathInside, normalizeProjectName, resolveProjectKey, toPosix } from '../shared/paths';
import { pickByRepo, pullRequestLabel, repoLeaf } from '../shared/repo';
import { evaluateAgentState, readCurrentCard } from '../shared/state';
import { ColumnScroller } from './columnScroller';
import {
  activateCurrentCard,
  clearCurrentCard,
  initializeStateFile,
  readState,
  relocateCurrentCard,
  repairStateFile,
  type StateSnapshot,
} from '../state/agentStateStore';
import { parseActionSettings, type SettingsHost } from '../settings';
import {
  CREATABLE_STATES,
  STATUS_BY_STATE,
  WORK_TYPES,
  fillCardTemplate,
  sanitizeCardName,
  templatePathForWorkType,
  todayIso,
  type WorkType,
} from '../shared/cardTemplate';

declare const require: (id: string) => unknown;

export const VIEW_TYPE_DASHBOARD = 'aob-dashboard';

const TEXT_FILTER_DEBOUNCE_MS = 150;

type ViewMode = 'board' | 'list' | 'projects';
type SinceField = DateField | 'mtime';
type SortField = DateField | 'mtime' | 'title' | 'project' | 'owner' | 'state';
type FilterKey = FilterField | 'states';

interface ProjectStatus {
  entry: ProjectEntry;
  statePath: string;
  exists: boolean;
  verdict: 'ok' | 'repair' | 'blocked' | 'missing';
  message: string;
  version: string | null;
  currentCardName: string | null;
  currentCardPath: string | null;
  targetProblem: string | null;
  declaredVault: string | null;
  snapshot: StateSnapshot | null;
  changes: string[];
  isNewerVersion?: boolean;
}

interface ScrollSnapshot {
  mode: string | null;
  top: number;
  left: number;
}

interface ProjectCandidate {
  path: string;
  name: string;
  slug: string | null;
}

type ActivationTarget =
  | { kind: 'existing'; status: ProjectStatus }
  | { kind: 'bootstrap'; candidate: ProjectCandidate };

const SINCE_LABELS: Record<SinceField, string> = {
  mtime: 'modificado desde',
  created: 'criado desde',
  started: 'iniciado desde',
  reviewed: 'em revisão desde',
  completed: 'concluído desde',
};

const SORT_LABELS: Record<SortField, string> = {
  mtime: 'modificado',
  created: 'criado',
  started: 'iniciado',
  reviewed: 'em revisão',
  completed: 'concluído',
  title: 'título',
  project: 'projeto',
  owner: 'owner',
  state: 'estado',
};

export class DashboardView extends ItemView {
  private readonly host: SettingsHost;
  private scan: BoardScan | null = null;
  private registry: RegistryResult | null = null;
  private projectIndex: ProjectIndex | null = null;
  private projectStatuses: ProjectStatus[] = [];
  private projectRemotes = new Map<string, string | null>();
  private projectCandidates: ProjectCandidate[] = [];
  private mode: ViewMode = 'board';
  private showUnconfigured = false;
  private loading = false;
  private fatalError: string | null = null;
  private lastScanAt: Date | null = null;
  private selectedPath: string | null = null;
  private activeCardPaths = new Set<string>();
  private refreshHandle: number | null = null;
  private textFilterHandle: number | null = null;
  private draggingCard: BoardCard | null = null;
  private moving = false;
  private besideLeaf: WorkspaceLeaf | null = null;
  private serving = false;

  private openFilter: FilterKey | null = null;
  private popoverEl: HTMLElement | null = null;
  private popoverQuery = '';
  private columnScroller: ColumnScroller | null = null;
  private readonly filterButtons = new Map<FilterKey, HTMLElement>();
  private filterStates = new Set<CardState>(CARD_STATES);
  private filterText = '';
  private filterSince = '';
  private filterSinceField: SinceField = 'mtime';
  private sortField: SortField = 'mtime';
  private sortDirection: 'asc' | 'desc' = 'desc';

  constructor(leaf: WorkspaceLeaf, host: SettingsHost) {
    super(leaf);
    this.host = host;
  }

  getViewType(): string {
    return VIEW_TYPE_DASHBOARD;
  }

  getDisplayText(): string {
    return 'Dashboard do Agent Obsidian';
  }

  getIcon(): string {
    return 'layout-dashboard';
  }

  isServing(): boolean {
    return this.serving;
  }

  async onOpen(): Promise<void> {
    this.serving = true;
    this.contentEl.addClass('aob-root');
    this.registerVaultEvents();
    const doc = this.contentEl.ownerDocument;
    this.registerDomEvent(doc, 'mousedown', (event) => this.handleDocumentPointer(event));
    this.registerDomEvent(doc, 'keydown', (event) => this.handleDocumentKey(event));
    await this.refresh();
  }

  async onClose(): Promise<void> {
    this.serving = false;
    this.host.refreshNoteBars();
    if (this.refreshHandle !== null) {
      window.clearTimeout(this.refreshHandle);
      this.refreshHandle = null;
    }
    this.cancelTextFilter();
  }

  onResize(): void {
    this.updateColumnButtons();
  }

  private updateColumnButtons(): void {
    this.columnScroller?.update();
  }

  private registerVaultEvents(): void {
    const onChange = (): void => this.scheduleRefresh();
    this.registerEvent(this.app.vault.on('create', onChange));
    this.registerEvent(this.app.vault.on('delete', onChange));
    this.registerEvent(this.app.vault.on('rename', onChange));
    this.registerEvent(this.app.vault.on('modify', onChange));
  }

  private scheduleRefresh(): void {
    if (this.refreshHandle !== null) window.clearTimeout(this.refreshHandle);
    this.refreshHandle = window.setTimeout(() => {
      this.refreshHandle = null;
      if (!this.loading) void this.refresh();
    }, 500);
  }

  async refresh(): Promise<void> {
    if (!Platform.isDesktopApp) {
      this.fatalError = 'Este plugin é desktop-only: depende de `fs` para ler o `.agent_obsidian` fora do vault.';
      this.render();
      return;
    }

    this.loading = true;
    this.fatalError = null;
    if (this.scan === null) this.render();

    try {
      this.scan = await scanBoard(this.app);
      this.projectIndex = readProjectIndex(projectIndexPath(this.vaultBasePath), {
        readFile: (path) => fs.readFileSync(path, 'utf8'),
        probe: probePath,
      });
      this.registry = this.discoverRegistry(this.projectIndex);
      this.projectStatuses = withStateFirst(this.registry.projects.map((entry) => this.inspectProject(entry)));
      this.projectRemotes = new Map(
        this.projectStatuses.map((status) => [
          status.entry.key,
          status.entry.repo !== undefined ? status.entry.repo : readRepoSlug(status.entry.path),
        ]),
      );
      this.projectCandidates = this.projectIndex === null ? this.buildProjectCandidates() : [];
      this.activeCardPaths = this.collectActiveCardPaths();
      this.lastScanAt = new Date();

      if (this.selectedPath !== null && cardByPath(this.scan, this.selectedPath) === undefined) {
        this.selectedPath = null;
      }
    } catch (error) {
      this.fatalError = error instanceof Error ? error.message : String(error);
    } finally {
      this.loading = false;
      this.render();
      this.host.refreshNoteBars();
    }
  }

  private discoverRegistry(index: ProjectIndex | null): RegistryResult {
    const input = {
      roots: this.host.settings.roots,
      extraProjects: this.host.settings.extraProjects,
      excludedPaths: this.host.settings.excludedPaths,
    };
    const deps = {
      homeDir: process.env.USERPROFILE ?? os.homedir(),
      probe: probePath,
      listDirectories: listDirectories,
    };
    return index === null ? discoverProjects(input, deps) : registryFromIndex(index, input, deps);
  }

  private inspectProject(entry: ProjectEntry): ProjectStatus {
    const statePath = nodePath.join(entry.path, '.agent_obsidian');
    const read = readState(statePath);

    if (read.error !== null) {
      return blockedStatus(entry, statePath, read.error, null);
    }
    if (read.snapshot === null) {
      return {
        entry,
        statePath,
        exists: false,
        verdict: 'missing',
        message: '`.agent_obsidian` ausente',
        version: null,
        currentCardName: null,
        currentCardPath: null,
        targetProblem: null,
        declaredVault: null,
        snapshot: null,
        changes: [],
      };
    }

    const vaultPath = this.vaultBasePath;
    const verdict = evaluateAgentState(read.snapshot.text, {
      vaultPath,
      projectName: memoryProjectName(entry),
    });

    if (verdict.kind === 'blocked') {
      return {
        ...blockedStatus(entry, statePath, verdict.message, read.snapshot),
        isNewerVersion: verdict.code === 'future-version',
      };
    }

    const current = readCurrentCard(verdict.data);
    const declaredVault = typeof verdict.data.vault_path === 'string' ? verdict.data.vault_path : vaultPath;
    const target = current.path === null ? null : checkCardTarget(current.path, declaredVault);

    return {
      entry,
      statePath,
      exists: true,
      verdict: verdict.kind === 'repair' ? 'repair' : 'ok',
      message:
        verdict.kind === 'repair'
          ? `precisa de reparo: ${verdict.changes.join(', ')}`
          : 'state íntegro',
      version: typeof verdict.data.version === 'string' ? verdict.data.version : null,
      currentCardName: current.name,
      currentCardPath: current.path,
      targetProblem: target,
      declaredVault,
      snapshot: read.snapshot,
      changes: verdict.kind === 'repair' ? verdict.changes : [],
    };
  }

  private get vaultBasePath(): string {
    const adapter = this.app.vault.adapter as unknown as { getBasePath?: () => string };
    return adapter.getBasePath?.() ?? '';
  }

  private get actions(): CopyAction[] {
    return withoutPullRequestCopy(parseActionSettings(this.host.settings.actionsJson).actions);
  }

  private render(): void {
    this.cancelTextFilter();
    const root = this.contentEl;
    const focus = captureFocus(root);
    const scroll = captureScroll(root);
    this.popoverEl = null;
    this.columnScroller = null;
    if (this.mode === 'projects' || this.fatalError !== null) this.openFilter = null;
    root.empty();
    try {
      this.renderContent(root);
    } finally {
      restoreFocus(root, focus);
      restoreScroll(root, scroll);
      this.updateColumnButtons();
    }
  }

  private renderContent(root: HTMLElement): void {
    this.renderHeader(root);

    if (this.loading && this.scan === null) {
      root.createDiv({ cls: 'aob-empty', text: 'Lendo o board e os projetos…' });
      return;
    }
    if (this.fatalError !== null) {
      root.createDiv({ cls: 'aob-error', text: this.fatalError });
      return;
    }
    if (this.scan === null) return;

    const body = root.createDiv({ cls: 'aob-body' });
    const main = body.createDiv({ cls: 'aob-main', attr: { 'data-mode': this.mode } });

    if (this.mode === 'projects') {
      this.renderProjects(main);
      return;
    }

    this.renderFilters(main);

    const results = main.createDiv({ cls: 'aob-results' });
    if (this.mode === 'list') {
      this.renderList(results);
      return;
    }
    this.renderKanban(results);
    this.columnScroller = new ColumnScroller(body, main);
  }

  private renderHeader(root: HTMLElement): void {
    const header = root.createDiv({ cls: 'aob-header' });

    const title = header.createDiv({ cls: 'aob-title' });
    title.createSpan({ text: 'Dashboard do Agent Obsidian' });

    const stamp = this.lastScanAt === null ? 'nunca' : this.lastScanAt.toLocaleTimeString();
    title.createSpan({ cls: 'aob-stamp', text: `última varredura: ${stamp}` });

    const tabs = header.createDiv({ cls: 'aob-tabs' });
    const renderTab = (mode: ViewMode, label: string): void => {
      const button = tabs.createEl('button', {
        cls: mode === this.mode ? 'aob-tab is-active' : 'aob-tab',
        text: label,
      });
      button.addEventListener('click', () => {
        this.mode = mode;
        this.render();
      });
    };
    renderTab('board', 'Kanban');
    renderTab('list', 'Lista');
    renderTab('projects', 'Projetos');

    const create = header.createEl('button', { cls: 'aob-button' });
    setIcon(create, 'file-plus');
    create.setAttribute('aria-label', 'Novo card');
    create.addEventListener('click', () => this.openCreateCardModal());

    const refresh = header.createEl('button', { cls: 'aob-button' });
    setIcon(refresh, 'refresh-cw');
    refresh.setAttribute('aria-label', 'Atualizar');
    refresh.addEventListener('click', () => void this.refresh());
  }

  private renderFilters(parent: HTMLElement): void {
    if (this.scan === null) return;
    const bar = parent.createDiv({ cls: 'aob-filters' });
    this.filterButtons.clear();

    for (const key of [...FILTER_FIELDS, 'states'] as FilterKey[]) {
      const anchor = bar.createDiv({ cls: 'aob-filter-anchor', attr: { 'data-filter': key } });
      const button = anchor.createEl('button', { cls: 'aob-filter-button', attr: { 'aria-haspopup': 'dialog' } });
      button.addEventListener('click', () => this.togglePopover(key));
      this.filterButtons.set(key, button);
    }
    this.updateFilterButtons();

    const text = bar.createEl('input', { cls: 'aob-input aob-search', type: 'search' });
    text.placeholder = 'buscar título ou descrição';
    text.setAttribute('data-focus-key', 'search');
    text.value = this.filterText;
    text.addEventListener('input', () => {
      this.filterText = text.value;
      this.scheduleTextFilter();
    });

    const since = bar.createDiv({ cls: 'aob-since' });
    const sinceField = since.createEl('select', { cls: 'aob-select' });
    for (const field of ['mtime', ...DATE_FIELDS] as SinceField[]) {
      sinceField.createEl('option', { value: field, text: SINCE_LABELS[field] });
    }
    sinceField.value = this.filterSinceField;
    sinceField.addEventListener('change', () => {
      this.filterSinceField = sinceField.value as SinceField;
      this.renderBodyOnly();
    });

    const sinceInput = since.createEl('input', { cls: 'aob-input', type: 'date' });
    sinceInput.value = this.filterSince;
    sinceInput.addEventListener('change', () => {
      this.filterSince = sinceInput.value;
      this.renderBodyOnly();
    });

    const sortField = this.renderSelect(bar, 'Ordenar por', (Object.keys(SORT_LABELS) as SortField[]).map((field) => ({
      value: field,
      label: SORT_LABELS[field],
    })), this.sortField, (value) => {
      this.sortField = value as SortField;
      this.renderBodyOnly();
    });

    const direction = sortField.createEl('button', {
      cls: 'aob-button aob-sort-direction',
      text: this.sortDirection === 'desc' ? '↓' : '↑',
      attr: { 'aria-label': 'Inverter a ordem' },
    });
    direction.addEventListener('click', () => {
      this.sortDirection = this.sortDirection === 'desc' ? 'asc' : 'desc';
      direction.setText(this.sortDirection === 'desc' ? '↓' : '↑');
      this.renderBodyOnly();
    });

    if (this.openFilter !== null) this.openPopover(this.openFilter);
  }

  private renderSelect(
    parent: HTMLElement,
    label: string,
    options: Array<{ value: string; label: string }>,
    current: string,
    onChange: (value: string) => void,
  ): HTMLElement {
    const wrapper = parent.createDiv({ cls: 'aob-field' });
    wrapper.createSpan({ cls: 'aob-field-label', text: label });
    const select = wrapper.createEl('select', { cls: 'aob-select' });
    for (const option of options) select.createEl('option', { value: option.value, text: option.label });
    select.value = current;
    select.addEventListener('change', () => onChange(select.value));
    return wrapper;
  }

  private updateFilterButtons(): void {
    if (this.scan === null) return;
    for (const field of FILTER_FIELDS) {
      const button = this.filterButtons.get(field);
      if (button === undefined) continue;
      const rule = this.host.settings.filters[field];
      const labels = new Map(this.ruleOptions(field).map((option) => [option.value, option.label]));
      button.setText(ruleSummary(rule, (value) => labels.get(value) ?? value));
      button.toggleClass('is-active', isRuleActive(rule));
      button.setAttribute('aria-expanded', String(this.openFilter === field));
    }
    const states = this.filterButtons.get('states');
    if (states !== undefined) {
      const existing = this.scan.existingStates;
      const shown = shownStates(existing, this.filterStates).length;
      states.setText(statesSummary(existing.length, shown));
      states.toggleClass('is-active', shown < existing.length);
      states.setAttribute('aria-expanded', String(this.openFilter === 'states'));
    }
  }

  private togglePopover(key: FilterKey): void {
    const opening = this.openFilter !== key;
    this.closePopover();
    if (!opening) return;
    this.openFilter = key;
    this.popoverQuery = '';
    this.openPopover(key);
    this.popoverEl?.querySelector<HTMLElement>('.aob-popover-search:not(.aob-hidden), input[type="checkbox"], select')?.focus();
  }

  private closePopover(returnFocus = false): void {
    const key = this.openFilter;
    this.popoverEl?.remove();
    this.popoverEl = null;
    this.openFilter = null;
    this.updateFilterButtons();
    if (returnFocus && key !== null) this.filterButtons.get(key)?.focus();
  }

  private openPopover(key: FilterKey): void {
    const anchor = this.filterButtons.get(key)?.parentElement;
    if (!(anchor instanceof HTMLElement)) {
      this.openFilter = null;
      return;
    }
    this.popoverEl?.remove();
    const popover = anchor.createDiv({ cls: 'aob-popover', attr: { role: 'dialog', 'aria-label': key } });
    this.popoverEl = popover;
    if (key === 'states') this.renderStatesPopover(popover);
    else this.renderRulePopover(popover, key);
    this.updateFilterButtons();

    const overflow = popover.getBoundingClientRect().right - this.contentEl.getBoundingClientRect().right;
    if (overflow > 0) popover.addClass('is-right-aligned');
  }

  private handleDocumentPointer(event: MouseEvent): void {
    if (this.popoverEl === null) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (this.popoverEl.parentElement?.contains(target)) return;
    this.closePopover();
  }

  private handleDocumentKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || this.popoverEl === null) return;
    event.preventDefault();
    event.stopPropagation();
    this.closePopover(true);
  }

  private renderRulePopover(popover: HTMLElement, field: FilterField): void {
    const header = popover.createDiv({ cls: 'aob-popover-header' });
    header.createSpan({ cls: 'aob-popover-title', text: FIELD_LABELS[field] });
    const operator = header.createEl('select', { cls: 'aob-select aob-popover-operator', attr: { 'aria-label': 'Operador' } });
    for (const option of FILTER_OPERATORS) {
      operator.createEl('option', { value: option, text: OPERATOR_LABELS[option] });
    }
    operator.value = this.host.settings.filters[field].operator;
    const clear = header.createEl('button', { cls: 'aob-popover-link aob-popover-clear', text: 'Limpar' });

    const search = popover.createEl('input', { cls: 'aob-input aob-popover-search', type: 'search' });
    search.placeholder = `buscar ${FIELD_LABELS[field].toLowerCase()}`;
    search.setAttribute('data-focus-key', 'popover-search');
    search.value = this.popoverQuery;
    const list = popover.createDiv({ cls: 'aob-popover-list' });
    const hint = popover.createDiv({ cls: 'aob-popover-hint' });

    const refreshList = (): void => {
      const rule = this.host.settings.filters[field];
      const needsValues = operatorNeedsValues(rule.operator);
      search.toggleClass('aob-hidden', !needsValues);
      list.toggleClass('aob-hidden', !needsValues);
      hint.toggleClass('aob-hidden', needsValues);
      hint.setText(needsValues ? '' : `"${OPERATOR_LABELS[rule.operator]}" não usa valores`);
      list.empty();
      if (!needsValues) return;
      const options = searchOptions(this.ruleOptions(field), this.popoverQuery);
      if (options.length === 0) {
        list.createDiv({ cls: 'aob-popover-empty', text: 'nada encontrado' });
        return;
      }
      for (const option of options) {
        const row = list.createEl('label', { cls: 'aob-popover-option', attr: { title: option.value } });
        const box = row.createEl('input', { type: 'checkbox', attr: { 'data-value': option.value } });
        box.checked = rule.values.includes(option.value);
        row.createSpan({ text: option.label });
        box.addEventListener('change', () => {
          this.applyRule(toggleRuleValue(this.host.settings.filters[field], option.value));
        });
      }
    };

    operator.addEventListener('change', () => {
      this.applyRule(setRuleOperator(this.host.settings.filters[field], operator.value as FilterOperator));
      refreshList();
    });
    clear.addEventListener('click', () => {
      this.applyRule(emptyFilterRules()[field]);
      operator.value = this.host.settings.filters[field].operator;
      this.popoverQuery = '';
      search.value = '';
      refreshList();
    });
    search.addEventListener('input', () => {
      this.popoverQuery = search.value;
      refreshList();
    });
    refreshList();
  }

  private renderStatesPopover(popover: HTMLElement): void {
    if (this.scan === null) return;
    const existing = this.scan.existingStates;
    const header = popover.createDiv({ cls: 'aob-popover-header' });
    header.createSpan({ cls: 'aob-popover-title', text: 'Estados' });
    const all = header.createEl('button', { cls: 'aob-popover-link aob-states-action', text: 'todos' });
    all.setAttribute('aria-label', 'Mostrar todos os estados');
    const none = header.createEl('button', { cls: 'aob-popover-link aob-states-action', text: 'nenhum' });
    none.setAttribute('aria-label', 'Esconder todos os estados');
    const list = popover.createDiv({ cls: 'aob-popover-list' });

    const refreshList = (): void => {
      list.empty();
      for (const state of existing) {
        const row = list.createEl('label', { cls: 'aob-popover-option', attr: { title: stateHint(state) } });
        const box = row.createEl('input', { type: 'checkbox', attr: { 'data-state': state } });
        box.checked = this.filterStates.has(state);
        row.createSpan({ text: stateLabel(state) });
        box.addEventListener('change', () => {
          if (box.checked) this.filterStates.add(state);
          else this.filterStates.delete(state);
          this.applyStates();
        });
      }
    };

    all.addEventListener('click', () => {
      this.filterStates = new Set(existing);
      this.applyStates();
      refreshList();
    });
    none.addEventListener('click', () => {
      this.filterStates = new Set();
      this.applyStates();
      refreshList();
    });
    refreshList();
  }

  private ruleOptions(field: FilterField): FilterOption[] {
    if (this.scan === null) return [];
    const { cards } = this.scan;
    const rules = this.host.settings.filters;
    const fixed: readonly string[] =
      field === 'workType' ? WORK_TYPES : field === 'origin' ? ORIGIN_VALUES : [];
    const values = availableFieldValues(cards, rules, field, fixed);
    if (field === 'project') {
      const everyProject = availableFieldValues(cards, { ...emptyFilterRules(), project: rules.project }, 'project');
      return projectFilterOptions(everyProject).filter((option) => values.includes(option.value));
    }
    if (field === 'origin') return values.map((value) => ({ value, label: originLabel(value) }));
    return values.map((value) => ({ value, label: value }));
  }

  private applyRule(rule: FilterRule): void {
    this.host.settings.filters[rule.field] = rule;
    void this.host.saveFilters();
    this.updateFilterButtons();
    this.renderBodyOnly();
  }

  private applyStates(): void {
    this.updateFilterButtons();
    this.renderBodyOnly();
  }

  private renderBodyOnly(): void {
    if (this.scan === null) return;
    const results = this.contentEl.querySelector('.aob-results');
    if (!(results instanceof HTMLElement)) {
      this.render();
      return;
    }
    results.empty();
    if (this.mode === 'board') this.renderKanban(results);
    else this.renderList(results);
    this.updateColumnButtons();
  }

  private scheduleTextFilter(): void {
    this.cancelTextFilter();
    this.textFilterHandle = window.setTimeout(() => {
      this.textFilterHandle = null;
      this.renderBodyOnly();
    }, TEXT_FILTER_DEBOUNCE_MS);
  }

  private cancelTextFilter(): void {
    if (this.textFilterHandle === null) return;
    window.clearTimeout(this.textFilterHandle);
    this.textFilterHandle = null;
  }

  private renderEmptyResult(parent: HTMLElement, visibleCardCount: number): boolean {
    const kind = emptyResultKind(this.filterStates.size, visibleCardCount);
    if (kind === null) return false;
    const box = parent.createDiv({ cls: 'aob-empty', text: EMPTY_RESULT_MESSAGES[kind] });
    if (kind === 'no-match' && this.hasNarrowingFilters()) {
      const reset = box.createEl('button', { cls: 'aob-button aob-reset-filters', text: 'limpar filtros' });
      reset.addEventListener('click', () => this.resetFilters());
    }
    return true;
  }

  private hasNarrowingFilters(): boolean {
    if (this.scan === null) return false;
    return (
      hasActiveRules(this.host.settings.filters) ||
      this.filterText.trim() !== '' ||
      this.filterSince !== '' ||
      this.filterStates.size < this.scan.existingStates.length
    );
  }

  private resetFilters(): void {
    if (this.scan === null) return;
    this.host.settings.filters = emptyFilterRules();
    void this.host.saveFilters();
    this.filterText = '';
    this.filterSince = '';
    this.filterStates = new Set(this.scan.existingStates);
    this.render();
  }

  private visibleCards(): BoardCard[] {
    if (this.scan === null) return [];

    let cards = this.scan.cards.filter((card) => this.filterStates.has(card.state));

    cards = applyFilterRules(cards, this.host.settings.filters);

    if (this.filterText.trim() !== '') {
      const needle = this.filterText.trim().toLowerCase();
      cards = cards.filter(
        (card) =>
          card.basename.toLowerCase().includes(needle) ||
          (card.sections['Descrição'] ?? '').toLowerCase().includes(needle),
      );
    }

    if (this.filterSince !== '') {
      const since = parseDateValue(this.filterSince);
      cards = cards.filter((card) => {
        if (since.kind !== 'valid') return true;
        const value =
          this.filterSinceField === 'mtime'
            ? ({ kind: 'valid', iso: isoFromTime(card.mtime), time: midnight(card.mtime) } as const)
            : card.dates[this.filterSinceField];
        return isOnOrAfter(value, since);
      });
    }

    return this.sortCards(cards);
  }

  private sortCards(cards: BoardCard[]): BoardCard[] {
    const field = this.sortField;

    if (field === 'title') {
      const sorted = [...cards].sort((left, right) => left.basename.localeCompare(right.basename));
      return this.sortDirection === 'asc' ? sorted : sorted.reverse();
    }
    if (field === 'project') {
      const sorted = [...cards].sort((left, right) =>
        (left.repo ?? '~').localeCompare(right.repo ?? '~'),
      );
      return this.sortDirection === 'asc' ? sorted : sorted.reverse();
    }
    if (field === 'owner') {
      const sorted = [...cards].sort((left, right) =>
        (left.owner ?? '~').localeCompare(right.owner ?? '~'),
      );
      return this.sortDirection === 'asc' ? sorted : sorted.reverse();
    }
    if (field === 'state') {
      const sorted = [...cards].sort(
        (left, right) => CARD_STATES.indexOf(left.state) - CARD_STATES.indexOf(right.state),
      );
      return this.sortDirection === 'asc' ? sorted : sorted.reverse();
    }
    if (field === 'mtime') {
      return sortWithEmptyLast(
        cards,
        (card) => ({ kind: 'valid', iso: isoFromTime(card.mtime), time: card.mtime }),
        this.sortDirection,
      );
    }

    const dateField = field as DateField;
    return sortWithEmptyLast(cards, (card) => card.dates[dateField], this.sortDirection);
  }

  private renderKanban(parent: HTMLElement): void {
    if (this.scan === null) return;
    const cards = this.visibleCards();

    if (this.renderEmptyResult(parent, cards.length)) return;

    const board = parent.createDiv({ cls: 'aob-kanban' });

    for (const state of shownStates(this.scan.existingStates, this.filterStates)) {
      const column = board.createDiv({ cls: 'aob-column' });
      this.makeDropTarget(column, state);
      const inColumn = cards.filter((card) => card.state === state);
      const header = column.createDiv({ cls: 'aob-column-header' });
      header.createSpan({
        cls: 'aob-column-name',
        text: stateLabel(state),
        attr: { 'data-state': state, title: stateHint(state) },
      });
      header.createSpan({ cls: 'aob-column-count', text: String(inColumn.length) });

      if (inColumn.length === 0) {
        column.addClass('is-empty');
        column.setAttribute('title', `${stateLabel(state)} (${state}): nenhum card`);
        continue;
      }

      for (const card of inColumn) this.renderCardTile(column, card);
    }
  }

  private makeDropTarget(column: HTMLElement, state: CardState): void {
    const accepts = (): boolean => this.draggingCard !== null && this.draggingCard.state !== state;

    column.addEventListener('dragover', (event) => {
      if (!accepts()) return;
      event.preventDefault();
      column.addClass('is-drop-target');
    });
    column.addEventListener('dragleave', (event) => {
      if (event.relatedTarget instanceof Node && column.contains(event.relatedTarget)) return;
      column.removeClass('is-drop-target');
    });
    column.addEventListener('drop', (event) => {
      column.removeClass('is-drop-target');
      const card = this.draggingCard;
      this.draggingCard = null;
      if (card === null || card.state === state) return;
      event.preventDefault();
      void this.moveCard(card, state);
    });
  }

  private renderCardTile(parent: HTMLElement, card: BoardCard): void {
    const tile = parent.createDiv({ cls: 'aob-card', attr: { 'data-card-path': card.path } });
    if (card.path === this.selectedPath) tile.addClass('is-selected');
    if (this.isActiveCard(card)) tile.addClass('is-active');

    const head = tile.createDiv({ cls: 'aob-card-head' });
    head.createDiv({ cls: 'aob-card-title', text: card.basename });
    this.renderCardMenuButton(head, card);
    const badges = tile.createDiv({ cls: 'aob-badges' });
    if (this.isActiveCard(card)) badges.createSpan({ cls: 'aob-badge is-active', text: 'ativo', attr: { title: ACTIVE_BADGE_HINT } });
    this.renderBadges(badges, card);

    tile.addEventListener('click', () => void this.selectAndOpen(card));
    tile.addEventListener('contextmenu', (event) => this.openCardMenu(event, card));
    this.makeDraggable(tile, card);
  }

  private renderCardMenuButton(parent: HTMLElement, card: BoardCard): void {
    const button = parent.createEl('button', {
      cls: 'aob-card-menu',
      text: '⋯',
      attr: { 'aria-label': CARD_MENU_LABEL, title: CARD_MENU_LABEL },
    });
    button.addEventListener('click', (event) => this.openCardMenu(event, card));
  }

  private async selectAndOpen(card: BoardCard): Promise<void> {
    this.selectedPath = card.path;
    this.highlightSelected();
    await this.openCardBeside(card.path);
    this.selectedElement()?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private cardElements(): HTMLElement[] {
    return Array.from(this.contentEl.querySelectorAll<HTMLElement>('[data-card-path]'));
  }

  private highlightSelected(): void {
    for (const element of this.cardElements()) {
      element.toggleClass('is-selected', element.getAttribute('data-card-path') === this.selectedPath);
    }
  }

  private selectedElement(): HTMLElement | undefined {
    return this.cardElements().find((element) => element.getAttribute('data-card-path') === this.selectedPath);
  }

  private makeDraggable(tile: HTMLElement, card: BoardCard): void {
    tile.setAttribute('draggable', 'true');
    tile.addEventListener('dragstart', (event) => {
      this.draggingCard = card;
      event.dataTransfer?.setData('text/plain', card.path);
      tile.addClass('is-dragging');
    });
    tile.addEventListener('dragend', () => {
      this.draggingCard = null;
      tile.removeClass('is-dragging');
    });
  }

  private renderBadges(parent: HTMLElement, card: BoardCard): void {
    if (card.repo !== null) {
      parent.createSpan({ cls: 'aob-badge', text: repoLeaf(card.repo) ?? card.repo, attr: { title: card.repo } });
    }
    this.renderWorkTypeBadge(parent, card);
    this.renderOriginBadge(parent, card);
    if (card.feature !== null) parent.createSpan({ cls: 'aob-badge', text: card.feature });
    if (isDivergent(card.state, card.status)) {
      parent.createSpan({
        cls: 'aob-badge is-warning',
        text: `status ${card.status.value}`,
        attr: { title: `O status do card diverge da pasta em que ele está (${card.state})` },
      });
    } else if (card.status.kind === 'missing') {
      parent.createSpan({ cls: 'aob-badge is-warning', text: 'sem status', attr: { title: 'O card não tem o campo status no cabeçalho' } });
    }
    this.renderIssueBadge(parent, card);
    if (card.prUrl !== null && !card.prInvalid) parent.createSpan({ cls: 'aob-badge', text: 'PR' });
  }

  private renderIssueBadge(parent: HTMLElement, card: BoardCard): void {
    const issues = validateCard(card);
    const severity = highestSeverity(issues);
    if (severity === 'error') {
      parent.createSpan({ cls: 'aob-badge is-error', text: 'validação', attr: { title: issuesHint(issues, 'error') } });
    } else if (severity === 'warning') {
      parent.createSpan({ cls: 'aob-badge is-warning', text: 'aviso', attr: { title: issuesHint(issues, 'warning') } });
    }
  }

  private renderList(parent: HTMLElement): void {
    const cards = this.visibleCards();
    const table = parent.createEl('table', { cls: 'aob-table' });
    const head = table.createEl('thead').createEl('tr');
    for (const label of ['Título', 'Projeto', 'Estado', 'Feature', this.listDateColumnLabel(), 'PR', '']) {
      head.createEl('th', { text: label });
    }

    const body = table.createEl('tbody');
    for (const card of cards) {
      const row = body.createEl('tr', { attr: { 'data-card-path': card.path } });
      if (card.path === this.selectedPath) row.addClass('is-selected');
      if (this.isActiveCard(card)) row.addClass('is-active');
      const titleCell = row.createEl('td');
      titleCell.createSpan({ text: card.basename });
      this.renderListBadges(titleCell, card);
      row.createEl('td', {
        text: card.repo === null ? '—' : (repoLeaf(card.repo) ?? card.repo),
        attr: card.repo === null ? {} : { title: card.repo },
      });
      row.createEl('td', { text: stateLabel(card.state), attr: { 'data-state': card.state, title: stateHint(card.state) } });
      row.createEl('td', { text: card.feature ?? '—' });
      const dateCell = row.createEl('td');
      if (this.sortField === 'mtime') dateCell.setText(formatIsoAsBr(isoFromTime(card.mtime)));
      else if ((DATE_FIELDS as readonly string[]).includes(this.sortField)) {
        dateCell.setText(formatDateBr(card.dates[this.sortField as DateField]) || '—');
      } else {
        dateCell.setText('—');
      }
      const pr = row.createEl('td');
      if (card.prUrl !== null && !card.prInvalid) {
        const link = pr.createEl('a', { text: 'abrir', href: card.prUrl });
        link.setAttribute('target', '_blank');
      } else {
        pr.setText(card.prInvalid ? 'inválido' : '—');
      }
      this.renderCardMenuButton(row.createEl('td'), card);
      row.addEventListener('click', () => void this.selectAndOpen(card));
      row.addEventListener('contextmenu', (event) => this.openCardMenu(event, card));
    }

    this.renderEmptyResult(parent, cards.length);
  }

  private listDateColumnLabel(): string {
    if (this.sortField === 'mtime') return 'Data (modificado)';
    if ((DATE_FIELDS as readonly string[]).includes(this.sortField)) {
      return `Data (${SORT_LABELS[this.sortField]})`;
    }
    return 'Data';
  }

  private renderWorkTypeBadge(parent: HTMLElement, card: BoardCard): void {
    if (!showsWorkTypeBadge(card.workType, card.workTypeInvalid)) return;
    const cls = card.workTypeInvalid ? 'aob-badge is-work-type is-warning' : workTypeBadgeClass(card.workType);
    parent.createSpan({ cls, text: card.workType, attr: { title: 'work_type' } });
  }

  private renderOriginBadge(parent: HTMLElement, card: BoardCard): void {
    if (!showsOriginBadge(card.origin, card.originInvalid)) return;
    const cls = card.originInvalid ? 'aob-badge is-origin is-warning' : 'aob-badge is-origin is-origin-ai';
    const title = card.originInvalid ? `origin inválido: ${card.origin}` : 'ideia da IA';
    parent.createSpan({ cls, text: card.originInvalid ? `${card.origin}?` : 'IA', attr: { title } });
  }

  private renderListBadges(parent: HTMLElement, card: BoardCard): void {
    const badges = parent.createDiv({ cls: 'aob-badges' });
    this.renderWorkTypeBadge(badges, card);
    this.renderOriginBadge(badges, card);
    if (this.isActiveCard(card)) badges.createSpan({ cls: 'aob-badge is-active', text: 'ativo', attr: { title: ACTIVE_BADGE_HINT } });
    this.renderIssueBadge(badges, card);
  }

  addCardMenuItems(menu: Menu, vaultPath: string): void {
    const card = this.cardAt(vaultPath);
    if (card === undefined) return;
    menu.addSeparator();
    this.fillCardMenu(menu, card);
  }

  renderNoteBar(bar: HTMLElement, vaultPath: string): boolean {
    const card = this.cardAt(vaultPath);
    if (card === undefined) return false;

    const actions = this.cardActionsFor(card);
    bar.createSpan({ cls: 'aob-note-bar-state', text: stateLabel(card.state), attr: { title: stateHint(card.state) } });
    const progress = taskProgressLabel(card.pendingTasks, card.totalTasks);
    if (progress !== null) bar.createSpan({ cls: 'aob-note-bar-info', text: progress });
    this.renderIssueBadge(bar, card);

    const move = bar.createEl('button', { cls: 'aob-button aob-move', text: `${MOVE_MENU_BUTTON} ▾` });
    move.addEventListener('click', (event) => this.showMenu(event, (menu) => this.addMoveItems(menu, card, actions)));
    if (actions.copies.length > 0) {
      const copy = bar.createEl('button', {
        cls: 'aob-button aob-copy-menu',
        text: `${COPY_MENU_BUTTON} ▾`,
        attr: { title: COPY_SECTION_HINT },
      });
      copy.addEventListener('click', (event) => this.showMenu(event, (menu) => this.addCopyItems(menu, actions)));
    }
    if (actions.activation !== null) this.renderActivationButton(bar, card, actions.activation);
    if (actions.prCopyText !== null) this.renderPullRequestCopy(bar, actions.prCopyText);
    if (actions.prUrl !== null) this.renderPullRequestLink(bar, actions.prUrl);
    return true;
  }

  private cardAt(vaultPath: string): BoardCard | undefined {
    return this.scan === null ? undefined : cardByPath(this.scan, vaultPath);
  }

  private openCardMenu(event: MouseEvent, card: BoardCard): void {
    event.preventDefault();
    event.stopPropagation();
    this.showMenu(event, (menu) => {
      menu.addItem((item) => item.setTitle(OPEN_BESIDE_LABEL).onClick(() => void this.selectAndOpen(card)));
      menu.addSeparator();
      this.fillCardMenu(menu, card);
    });
  }

  private showMenu(event: MouseEvent, fill: (menu: Menu) => void): void {
    const menu = new Menu();
    fill(menu);
    menu.showAtMouseEvent(event);
  }

  private fillCardMenu(menu: Menu, card: BoardCard): void {
    const actions = this.cardActionsFor(card);
    this.addMoveItems(menu, card, actions);
    if (actions.copies.length > 0) {
      menu.addSeparator();
      this.addCopyItems(menu, actions);
    }
    if (actions.activation !== null || actions.prUrl !== null) menu.addSeparator();
    if (actions.activation !== null) {
      const enabled = actions.activation.enabled;
      menu.addItem((item) =>
        item.setTitle(ACTIVATE_BUTTON).setDisabled(!enabled).onClick(() => void this.activateFromActions(card)),
      );
    }
    if (actions.prCopyText !== null) {
      const text = actions.prCopyText;
      menu.addItem((item) => item.setTitle(COPY_PR_LABEL).onClick(() => void this.copyText(text, PR_COPIED_LABEL)));
    }
    if (actions.prUrl !== null) {
      const url = actions.prUrl;
      menu.addItem((item) => item.setTitle(`${OPEN_PR_LABEL} (${pullRequestLabel(url)})`).onClick(() => window.open(url, '_blank')));
    }
  }

  private addMoveItems(menu: Menu, card: BoardCard, actions: CardActions): void {
    menu.addItem((item) => item.setTitle(MOVE_MENU_BUTTON).setIsLabel(true));
    for (const state of actions.moveTargets) {
      menu.addItem((item) => item.setTitle(stateLabel(state)).onClick(() => void this.moveCard(card, state)));
    }
  }

  private addCopyItems(menu: Menu, actions: CardActions): void {
    for (const copy of actions.copies) {
      menu.addItem((item) => item.setTitle(copyButtonLabel(copy.label)).onClick(() => void this.copyText(copy.text)));
    }
  }

  private renderActivationButton(parent: HTMLElement, card: BoardCard, activation: ActivationChoice): void {
    const button = parent.createEl('button', { cls: 'aob-button aob-activate', text: ACTIVATE_BUTTON });
    if (!activation.enabled) {
      button.disabled = true;
      if (activation.blocker !== null) button.setAttribute('title', activation.blocker);
      return;
    }
    button.addEventListener('click', () => void this.activateFromActions(card));
  }

  private renderPullRequestCopy(parent: HTMLElement, text: string): void {
    const button = parent.createEl('button', { cls: 'aob-button aob-copy-pr', text: COPY_PR_LABEL });
    button.addEventListener('click', () => void this.copyText(text, PR_COPIED_LABEL));
  }

  private renderPullRequestLink(parent: HTMLElement, url: string): void {
    const link = parent.createEl('a', { cls: 'aob-open-pr', text: `${OPEN_PR_LABEL} (${pullRequestLabel(url)})`, href: url });
    link.setAttribute('target', '_blank');
    link.setAttribute('title', url);
  }

  private async activateFromActions(card: BoardCard): Promise<void> {
    const { target } = this.activationFor(card);
    if (target !== null) await this.activateCard(card, target);
  }

  private cardActionsFor(card: BoardCard): CardActions {
    const prUrl = card.prUrl !== null && !card.prInvalid ? card.prUrl : null;
    return cardActions({
      cardName: card.basename,
      state: card.state,
      hasRepo: card.repo !== null,
      activationBlocker: this.activationFor(card).blocker,
      prUrl,
      copies: actionsForCard(this.actions, { state: card.state, hasPr: prUrl !== null }).map((action) => ({
        label: action.label,
        text: this.copyTextFor(action, card, prUrl),
      })),
    });
  }

  private copyTextFor(action: CopyAction, card: BoardCard, prUrl: string | null): string {
    return substitutePlaceholders(action.text, {
      name: card.basename,
      path: toPosix(this.absoluteVaultPath(card.path)),
      link: this.obsidianLink(card.path),
      wikilink: `[[${card.basename}]]`,
      pr: card.basename,
      pr_url: prUrl ?? '',
      project: card.repo ?? '',
      feature: card.feature ?? '',
      branch: this.branchOf(card),
    });
  }

  private activationFor(card: BoardCard): { target: ActivationTarget | null; blocker: string | null } {
    if (card.repo === null) {
      return { target: null, blocker: 'card sem `repo:`: não há projeto para ativar' };
    }

    const status = this.projectForCard(card);
    if (status !== null && status.verdict === 'missing') {
      return this.bootstrapActivation(card, { path: status.entry.path, name: status.entry.name, slug: card.repo });
    }
    if (status !== null) {
      if (status.snapshot === null) return { target: null, blocker: 'projeto sem `.agent_obsidian`' };
      if (status.verdict === 'blocked') return { target: null, blocker: status.message };
      if (this.isActiveCard(card)) {
        return { target: null, blocker: 'este card já é o ativo do projeto' };
      }

      const problem = this.cardTargetProblem(card, status);
      if (problem !== null) return { target: null, blocker: problem };

      return { target: { kind: 'existing', status }, blocker: null };
    }

    const candidate = this.fallbackFor(card);
    if (candidate === null) return { target: null, blocker: this.unknownRepoBlocker() };
    return this.bootstrapActivation(card, candidate);
  }

  private bootstrapActivation(
    card: BoardCard,
    candidate: ProjectCandidate,
  ): { target: ActivationTarget | null; blocker: string | null } {
    const problem = checkCardTarget(
      nodePath.resolve(this.absoluteVaultPath(card.path)),
      this.vaultBasePath,
    );
    if (problem !== null) return { target: null, blocker: problem };

    return { target: { kind: 'bootstrap', candidate }, blocker: null };
  }

  private unknownRepoBlocker(): string {
    if (this.projectIndex !== null) {
      return 'nenhum projeto do índice tem este repositório: confira o `repo:` do card ou reindexe com `index_projects.py` se o projeto foi clonado depois da última indexação';
    }
    return 'nenhum projeto registrado nem pasta sob as raízes tem este repositório: confira o `repo:` do card e as raízes nas settings';
  }

  private projectForCard(card: BoardCard): ProjectStatus | null {
    if (card.repo === null) return null;
    return pickByRepo(
      card.repo,
      this.projectStatuses,
      (status) => this.projectRemotes.get(status.entry.key) ?? null,
      (status) => status.entry.name,
    );
  }

  private fallbackFor(card: BoardCard): ProjectCandidate | null {
    if (card.repo === null) return null;
    return pickByRepo(
      card.repo,
      this.projectCandidates,
      (candidate) => candidate.slug,
      (candidate) => candidate.name,
    );
  }

  private buildProjectCandidates(): ProjectCandidate[] {
    const home = process.env.USERPROFILE ?? os.homedir();
    const excluded = new Set(
      this.host.settings.excludedPaths
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
        .map((entry) => resolveProjectKey(expandHome(entry, home))),
    );
    const directories = new Set<string>();

    for (const rawRoot of this.host.settings.roots) {
      if (rawRoot.trim() === '') continue;
      const root = nodePath.resolve(expandHome(rawRoot, home));
      if (probePath(root) !== 'dir') continue;

      let entries: string[];
      try {
        entries = listDirectories(root);
      } catch {
        continue;
      }
      for (const name of entries) {
        if (name.startsWith('.') || name === 'node_modules') continue;
        const child = nodePath.join(root, name);
        if (probePath(child) === 'dir') directories.add(child);
      }
    }

    for (const rawManual of this.host.settings.extraProjects) {
      if (rawManual.trim() === '') continue;
      directories.add(nodePath.resolve(expandHome(rawManual, home)));
    }

    return [...directories]
      .filter((path) => !excluded.has(resolveProjectKey(path)))
      .filter((path) => probePath(nodePath.join(path, '.agent_obsidian')) !== 'file')
      .map((path) => ({ path, name: normalizeProjectName(path), slug: readRepoSlug(path) }));
  }

  private cardTargetProblem(card: BoardCard, status: ProjectStatus): string | null {
    if (status.declaredVault === null) return null;
    return checkCardTarget(nodePath.resolve(this.absoluteVaultPath(card.path)), status.declaredVault);
  }

  private async activateCard(card: BoardCard, target: ActivationTarget): Promise<void> {
    if (target.kind === 'bootstrap') {
      await this.activateInNewProject(card, target.candidate);
      return;
    }

    const status = target.status;
    const replacesOther = status.currentCardName !== null && !this.isActiveCard(card);
    if (replacesOther) {
      const confirmed = await confirmDestructive(
        this.app,
        replaceActiveCardDialog(card.basename, status.entry.name, status.currentCardName ?? ''),
      );
      if (!confirmed) return;
    }

    const fresh = readState(status.statePath);
    if (fresh.error !== null) {
      new Notice(`${status.entry.name}: ${fresh.error}`, 8000);
      return;
    }
    if (fresh.snapshot === null) {
      new Notice(`${status.entry.name}: \`.agent_obsidian\` não existe mais`, 8000);
      return;
    }

    const outcome = activateCurrentCard(
      status.statePath,
      fresh.snapshot,
      { vaultPath: this.vaultBasePath, projectName: memoryProjectName(status.entry) },
      { name: card.basename, path: nodePath.resolve(this.absoluteVaultPath(card.path)) },
    );
    new Notice(`${status.entry.name}: ${outcome.message}`, outcome.kind === 'blocked' ? 8000 : 4000);
    await this.refresh();
  }

  private async activateInNewProject(card: BoardCard, candidate: ProjectCandidate): Promise<void> {
    const statePath = nodePath.join(candidate.path, '.agent_obsidian');
    const confirmed = await confirmDestructive(
      this.app,
      prepareProjectDialog(card.basename, candidate.name),
    );
    if (!confirmed) return;

    const outcome = initializeStateFile(
      statePath,
      { vaultPath: this.vaultBasePath, projectName: candidate.name },
      { name: card.basename, path: nodePath.resolve(this.absoluteVaultPath(card.path)) },
    );
    new Notice(`${candidate.name}: ${outcome.message}`, outcome.kind === 'blocked' ? 8000 : 4000);
    await this.refresh();
  }

  private async moveCard(card: BoardCard, to: CardState): Promise<void> {
    if (this.moving) return;
    const plan = planMove(card.path, card.state, to, (path) => this.app.vault.getAbstractFileByPath(path) !== null);
    if (plan.kind === 'conflict') {
      new Notice(moveConflictMessage(card.basename, to), 8000);
      return;
    }
    if (plan.kind !== 'move') return;

    const file = this.app.vault.getAbstractFileByPath(card.path);
    if (!(file instanceof TFile)) {
      new Notice(moveFailedMessage(card.basename, 'o arquivo não está mais no vault'), 8000);
      return;
    }
    if (plan.flow && !(await this.confirmFlowMove(card, to))) return;

    this.moving = true;
    try {
      await this.relocateCardFile(card, file, plan.targetFolder, plan.targetPath, to);
    } finally {
      this.moving = false;
    }
    await this.refresh();
  }

  private async confirmFlowMove(card: BoardCard, to: CardState): Promise<boolean> {
    const choice = await chooseFlowMove(this.app, flowMoveDialog(card.basename, to));
    if (choice === 'move') return true;
    if (choice === 'copy') {
      const command = flowCommand(to, toPosix(this.absoluteVaultPath(card.path)));
      if (command !== null) await this.copyText(command);
    }
    return false;
  }

  private async relocateCardFile(
    card: BoardCard,
    file: TFile,
    targetFolder: string,
    targetPath: string,
    to: CardState,
  ): Promise<void> {
    const previousAbsolute = nodePath.resolve(this.absoluteVaultPath(card.path));
    const activeProjects = this.projectsWithActiveCard(previousAbsolute);

    try {
      if (this.app.vault.getAbstractFileByPath(targetFolder) === null) {
        await this.app.vault.createFolder(targetFolder);
      }
      await this.app.fileManager.renameFile(file, targetPath);
    } catch (error) {
      new Notice(moveFailedMessage(card.basename, describeError(error)), 8000);
      return;
    }

    if (this.selectedPath === card.path) this.selectedPath = targetPath;
    await this.updateMovedFrontmatter(card, file, to);
    this.relocateActiveCard(activeProjects, previousAbsolute, nodePath.resolve(this.absoluteVaultPath(targetPath)));
    new Notice(moveDoneMessage(card.basename, to), 4000);
  }

  private async updateMovedFrontmatter(card: BoardCard, file: TFile, to: CardState): Promise<void> {
    try {
      await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) =>
        applyMoveFrontmatter(frontmatter, to, todayIso()),
      );
    } catch (error) {
      new Notice(statusNotUpdatedMessage(card.basename, describeError(error)), 8000);
    }
  }

  private projectsWithActiveCard(absoluteCardPath: string): ProjectStatus[] {
    const home = process.env.USERPROFILE ?? os.homedir();
    const key = resolveProjectKey(absoluteCardPath);
    return this.projectStatuses.filter(
      (status) =>
        status.currentCardPath !== null &&
        status.currentCardPath !== '' &&
        resolveProjectKey(expandHome(status.currentCardPath, home)) === key,
    );
  }

  private relocateActiveCard(projects: ProjectStatus[], previousPath: string, newPath: string): void {
    for (const status of projects) {
      const outcome = relocateCurrentCard(status.statePath, previousPath, newPath);
      if (outcome.kind === 'blocked') {
        new Notice(activeCardPathKeptMessage(status.entry.name, outcome.message), 10000);
      }
    }
  }

  private branchOf(card: BoardCard): string {
    const file = this.app.vault.getAbstractFileByPath(card.path);
    if (!(file instanceof TFile)) return '';
    const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter as
      | Record<string, unknown>
      | undefined;
    const branch = frontmatter?.branch;
    return typeof branch === 'string' ? branch : '';
  }

  private absoluteVaultPath(vaultRelativePath: string): string {
    const base = this.vaultBasePath;
    if (base === '') return vaultRelativePath;
    return nodePath.join(base, ...vaultRelativePath.split('/'));
  }

  private obsidianLink(vaultRelativePath: string): string {
    const vaultName = this.app.vault.getName();
    const filePath = vaultRelativePath.replace(/\.md$/i, '');
    return `obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(filePath)}`;
  }

  private async copyText(text: string, copiedLabel = COPIED_LABEL): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      new Notice(copiedLabel, 4000);
    } catch (error) {
      new Notice(`Não foi possível copiar: ${describeError(error)}\nTexto: ${text}`, 8000);
    }
  }

  private renderProjects(parent: HTMLElement): void {
    if (this.registry === null) return;

    parent.createEl('h3', { cls: 'aob-section-title', text: PROJECTS_TITLE });
    parent.createDiv({ cls: 'aob-hint', text: PROJECTS_INTRO });

    const unconfigured = this.projectStatuses.filter((status) => status.verdict === 'missing').length;
    const toolbar = parent.createDiv({ cls: 'aob-filters' });
    toolbar.createSpan({
      cls: 'aob-field-label',
      text: projectsSummary(
        this.projectStatuses.length,
        unconfigured,
        this.showUnconfigured,
        this.projectIndex !== null,
        this.host.settings.roots.length,
      ),
    });
    if (unconfigured > 0) {
      const toggle = toolbar.createEl('button', {
        cls: 'aob-button',
        text: toggleUnconfiguredLabel(unconfigured, this.showUnconfigured),
      });
      toggle.addEventListener('click', () => {
        this.showUnconfigured = !this.showUnconfigured;
        this.render();
      });
    }

    if (this.projectIndex !== null && this.projectIndex.discarded > 0) {
      parent.createDiv({ cls: 'aob-hint', text: indexDiscardedText(this.projectIndex.discarded) });
    }

    if (this.registry.errors.length > 0) {
      const errors = parent.createDiv({ cls: 'aob-error-block' });
      errors.createEl('strong', { text: DISCOVERY_ERRORS_TITLE });
      const list = errors.createEl('ul');
      for (const error of this.registry.errors) {
        list.createEl('li', {
          text: discoveryErrorText(error.scope, error.message),
          attr: { title: error.path },
        });
      }
    }

    if (this.registry.duplicates.length > 0) {
      parent.createDiv({
        cls: 'aob-hint',
        text: duplicatesText(this.registry.duplicates.length),
        attr: { title: this.registry.duplicates.join('\n') },
      });
    }

    if (this.projectStatuses.length === 0) {
      parent.createDiv({ cls: 'aob-empty', text: NO_PROJECTS_TEXT });
      return;
    }

    const visible = visibleProjects(this.projectStatuses, this.showUnconfigured);
    const table = parent.createEl('table', { cls: 'aob-table' });
    const head = table.createEl('thead').createEl('tr');
    for (const label of PROJECT_COLUMNS) head.createEl('th', { text: label });

    const body = table.createEl('tbody');
    for (const status of visible) this.renderProjectRow(body, status);
  }

  private renderProjectRow(body: HTMLElement, status: ProjectStatus): void {
    const row = body.createEl('tr');

    const nameCell = row.createEl('td');
    nameCell.createDiv({ cls: 'aob-card-title', text: status.entry.name, attr: { title: status.entry.path } });

    const stateCell = row.createEl('td');
    stateCell.createSpan({
      cls: `aob-badge is-${status.verdict === 'ok' ? 'done' : 'warning'}`,
      text: configLabel(status.verdict),
      attr: { title: configTooltip(status.version, status.message) },
    });
    if (status.verdict !== 'ok' && status.verdict !== 'missing') {
      stateCell.createDiv({ cls: 'aob-hint', text: configMessage(status.verdict, status.changes, status.isNewerVersion) });
    }

    const cardCell = row.createEl('td');
    if (status.currentCardName === null) {
      cardCell.setText(NO_ACTIVE_CARD);
    } else {
      cardCell.createDiv({
        cls: 'aob-card-title',
        text: status.currentCardName,
        attr: { title: status.currentCardPath ?? '' },
      });
      if (status.targetProblem !== null) {
        cardCell.createDiv({ cls: 'aob-badge is-error', text: cardProblemText(status.targetProblem) });
      }
    }

    const actions = row.createEl('td', { cls: 'aob-actions' });
    this.renderProjectActions(actions, status);
  }

  private renderProjectActions(parent: HTMLElement, status: ProjectStatus): void {
    if (status.currentCardPath !== null && status.targetProblem === null) {
      const open = parent.createEl('button', {
        cls: 'aob-button',
        text: OPEN_CARD_BUTTON,
        attr: { title: OPEN_CARD_HELP },
      });
      open.addEventListener('click', () => void this.openAbsoluteCard(status));
    }

    const openFolder = parent.createEl('button', {
      cls: 'aob-button',
      text: OPEN_FOLDER_BUTTON,
      attr: { title: OPEN_FOLDER_HELP },
    });
    openFolder.addEventListener('click', () => void openInSystem(status.entry.path));

    if (status.verdict === 'repair') {
      const repair = parent.createEl('button', {
        cls: 'aob-button',
        text: FIX_CONFIG_BUTTON,
        attr: { title: FIX_CONFIG_HELP },
      });
      repair.addEventListener('click', () => void this.repairProject(status));
    }

    if (status.currentCardName !== null && status.verdict !== 'blocked') {
      const dangerZone = parent.createDiv({ cls: 'aob-danger-zone' });
      const clear = dangerZone.createEl('button', {
        cls: 'aob-button is-danger',
        text: CLEAR_ACTIVE_CARD_BUTTON,
        attr: { title: CLEAR_CARD_HELP },
      });
      clear.addEventListener('click', () => void this.confirmClear(status));
    }
  }

  private async repairProject(status: ProjectStatus): Promise<void> {
    const confirmed = await confirmDestructive(this.app, fixConfigDialog(status.entry.name, status.changes));
    if (!confirmed) return;

    const outcome = repairStateFile(status.statePath, {
      vaultPath: this.vaultBasePath,
      projectName: memoryProjectName(status.entry),
    });
    new Notice(
      `${status.entry.name}: ${fixConfigOutcomeText(outcome.kind, outcome.message)}`,
      outcome.kind === 'blocked' ? 8000 : 4000,
    );
    await this.refresh();
  }

  private async confirmClear(status: ProjectStatus): Promise<void> {
    if (status.snapshot === null) return;

    const snapshot = status.snapshot;
    const confirmed = await confirmDestructive(
      this.app,
      clearActiveCardDialog(status.entry.name, status.currentCardName),
    );
    if (!confirmed) return;

    const outcome = clearCurrentCard(status.statePath, snapshot, {
      vaultPath: this.vaultBasePath,
      projectName: memoryProjectName(status.entry),
    });
    new Notice(
      `${status.entry.name}: ${clearOutcomeText(outcome.kind, outcome.message)}`,
      outcome.kind === 'blocked' ? 8000 : 4000,
    );
    await this.refresh();
  }

  private async openCardBeside(vaultRelativePath: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(vaultRelativePath);
    if (!(file instanceof TFile)) {
      new Notice(CARD_FILE_MISSING);
      return;
    }
    await this.cardLeaf().openFile(file);
  }

  private cardLeaf(): WorkspaceLeaf {
    if (this.besideLeaf === null || !this.isLeafOpen(this.besideLeaf)) this.besideLeaf = this.createCardLeaf();
    return this.besideLeaf;
  }

  private createCardLeaf(): WorkspaceLeaf {
    const workspace = this.app.workspace;
    if (this.leaf.getRoot() === workspace.rootSplit) return workspace.createLeafBySplit(this.leaf, 'vertical');
    return workspace.getLeaf('tab');
  }

  private isLeafOpen(leaf: WorkspaceLeaf): boolean {
    let open = false;
    this.app.workspace.iterateAllLeaves((candidate) => {
      if (candidate === leaf) open = true;
    });
    return open && leaf !== this.leaf;
  }

  private async openAbsoluteCard(status: ProjectStatus): Promise<void> {
    if (status.currentCardPath === null) return;

    const vaultRelative = this.vaultRelativePath(status.currentCardPath);
    if (vaultRelative !== null) {
      await this.openCardBeside(vaultRelative);
      return;
    }

    await openInSystem(status.currentCardPath);
  }

  private vaultRelativePath(absolutePath: string): string | null {
    const base = this.vaultBasePath;
    if (base === '' || !isPathInside(absolutePath, base)) return null;
    return nodePath.relative(base, absolutePath).split(nodePath.sep).join('/');
  }

  private collectActiveCardPaths(): Set<string> {
    const home = process.env.USERPROFILE ?? os.homedir();
    const paths = new Set<string>();
    for (const status of this.projectStatuses) {
      if (status.currentCardPath === null || status.currentCardPath === '') continue;
      paths.add(nodePath.resolve(expandHome(status.currentCardPath, home)).toLowerCase());
    }
    return paths;
  }

  private isActiveCard(card: BoardCard): boolean {
    if (this.activeCardPaths.size === 0) return false;
    const absolute = nodePath.resolve(this.absoluteVaultPath(card.path)).toLowerCase();
    return this.activeCardPaths.has(absolute);
  }

  private openCreateCardModal(): void {
    new CreateCardModal(this.app, (title, state, feature, workType) => {
      void this.createCard(title, state, feature, workType);
    }).open();
  }

  private async createCard(
    title: string,
    state: CardState,
    feature: string,
    workType: WorkType,
  ): Promise<void> {
    const name = sanitizeCardName(title);
    if (name === '') {
      new Notice('Informe um título para o card.');
      return;
    }

    const targetPath = `${BOARD_FOLDER}/${state}/${name}.md`;
    if (this.app.vault.getAbstractFileByPath(targetPath) !== null) {
      new Notice(`Já existe um arquivo em ${targetPath}.`);
      return;
    }

    const templatePath = templatePathForWorkType(workType);
    const templateFile = this.app.vault.getAbstractFileByPath(templatePath);
    if (!(templateFile instanceof TFile)) {
      new Notice(`Template não encontrado: ${templatePath}`);
      return;
    }

    const template = await this.app.vault.cachedRead(templateFile);
    const content = fillCardTemplate(template, {
      repo: '',
      branch: '',
      status: STATUS_BY_STATE[state],
      feature: feature.trim(),
      created: todayIso(),
      owner: this.host.settings.defaultOwner,
      origin: 'user',
    });

    try {
      const created = await this.app.vault.create(targetPath, content);
      this.selectedPath = created.path;
    } catch (error) {
      new Notice(`Não foi possível criar "${name}": ${describeError(error)}`, 8000);
      return;
    }
    new Notice(`Card criado em ${state}.`);
    await this.refresh();
  }
}

interface FocusSnapshot {
  key: string;
  start: number | null;
  end: number | null;
}

function captureFocus(root: HTMLElement): FocusSnapshot | null {
  const active = root.ownerDocument.activeElement;
  if (!(active instanceof HTMLInputElement) || !root.contains(active)) return null;
  const key = active.getAttribute('data-focus-key');
  if (key === null) return null;
  return { key, start: active.selectionStart, end: active.selectionEnd };
}

function restoreFocus(root: HTMLElement, snapshot: FocusSnapshot | null): void {
  if (snapshot === null) return;
  const input = root.querySelector(`input[data-focus-key="${snapshot.key}"]`);
  if (!(input instanceof HTMLInputElement)) return;
  input.focus();
  if (snapshot.start !== null && snapshot.end !== null) input.setSelectionRange(snapshot.start, snapshot.end);
}

function captureScroll(root: HTMLElement): ScrollSnapshot | null {
  const main = root.querySelector('.aob-main');
  if (main === null) return null;
  return { mode: main.getAttribute('data-mode'), top: main.scrollTop, left: main.scrollLeft };
}

function restoreScroll(root: HTMLElement, snapshot: ScrollSnapshot | null): void {
  const main = root.querySelector('.aob-main');
  if (snapshot === null || main === null || main.getAttribute('data-mode') !== snapshot.mode) return;
  main.scrollTop = snapshot.top;
  main.scrollLeft = snapshot.left;
}

function isoFromTime(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

function midnight(time: number): number {
  const date = new Date(time);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function probePath(target: string): FsProbe {
  try {
    return fs.statSync(target).isDirectory() ? 'dir' : 'file';
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return 'missing';
    return 'denied';
  }
}

function listDirectories(target: string): string[] {
  return fs
    .readdirSync(target, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

function projectFilterOptions(repos: string[]): Array<{ value: string; label: string }> {
  const leaves = repos.map((repo) => repoLeaf(repo) ?? repo);
  return repos.map((repo, index) => {
    const leaf = leaves[index];
    const repeated = leaves.filter((other) => other === leaf).length > 1;
    return { value: repo, label: repeated ? repo : leaf };
  });
}

function withStateFirst(statuses: ProjectStatus[]): ProjectStatus[] {
  const withState = statuses.filter((status) => status.verdict !== 'missing');
  const withoutState = statuses.filter((status) => status.verdict === 'missing');
  return [...withState, ...withoutState];
}

function blockedStatus(
  entry: ProjectEntry,
  statePath: string,
  message: string,
  snapshot: StateSnapshot | null,
): ProjectStatus {
  return {
    entry,
    statePath,
    exists: true,
    verdict: 'blocked',
    message,
    version: null,
    currentCardName: null,
    currentCardPath: null,
    targetProblem: null,
    declaredVault: null,
    snapshot,
    changes: [],
  };
}

function checkCardTarget(cardPath: string, declaredVault: string): string | null {
  const expanded = expandHome(cardPath, process.env.USERPROFILE ?? os.homedir());

  let real: string;
  try {
    real = fs.realpathSync(expanded);
  } catch {
    return 'not_found';
  }

  if (!real.toLowerCase().endsWith('.md')) return 'not_markdown';

  const boardRoot = nodePath.join(declaredVault, 'board');
  if (!isPathInside(real, boardRoot)) return 'outside_board';

  const relative = nodePath.relative(boardRoot, real).split(nodePath.sep);
  if (relative.length < 2 || relative.length > 3) return 'outside_state_folder';

  const state = relative[0];
  if (!(CARD_STATES as readonly string[]).includes(state)) {
    return `unknown_state:${state}`;
  }

  return null;
}

async function openInSystem(target: string): Promise<void> {
  try {
    const electron = require('electron') as { shell?: { openPath?: (path: string) => Promise<string> } };
    const result = await electron.shell?.openPath?.(target);
    if (result !== undefined && result !== '') new Notice(`Não foi possível abrir: ${result}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    new Notice(`Não foi possível abrir ${target}: ${message}`);
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type FlowMoveChoice = 'move' | 'copy' | 'cancel';

function chooseFlowMove(app: App, dialog: FlowMoveDialogText): Promise<FlowMoveChoice> {
  return new Promise((resolve) => {
    new FlowMoveModal(app, dialog, resolve).open();
  });
}

class FlowMoveModal extends Modal {
  private readonly dialog: FlowMoveDialogText;
  private readonly resolve: (choice: FlowMoveChoice) => void;
  private answered = false;

  constructor(app: App, dialog: FlowMoveDialogText, resolve: (choice: FlowMoveChoice) => void) {
    super(app);
    this.dialog = dialog;
    this.resolve = resolve;
  }

  onOpen(): void {
    this.titleEl.setText(this.dialog.title);
    this.contentEl.createEl('p', { text: this.dialog.body });

    const buttons = this.contentEl.createDiv({ cls: 'aob-modal-buttons' });
    this.addChoice(buttons, 'Cancelar', 'cancel', 'aob-button');
    this.addChoice(buttons, this.dialog.copyLabel, 'copy', 'aob-button');
    this.addChoice(buttons, this.dialog.confirmLabel, 'move', 'aob-button is-danger');
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.answered) this.resolve('cancel');
  }

  private addChoice(parent: HTMLElement, label: string, choice: FlowMoveChoice, cls: string): void {
    const button = parent.createEl('button', { cls, text: label });
    button.addEventListener('click', () => this.finish(choice));
  }

  private finish(choice: FlowMoveChoice): void {
    this.answered = true;
    this.resolve(choice);
    this.close();
  }
}

function confirmDestructive(app: App, dialog: DialogText): Promise<boolean> {
  return new Promise((resolve) => {
    const modal = new ConfirmModal(app, dialog.title, dialog.body, dialog.confirmLabel, resolve);
    modal.open();
  });
}

class ConfirmModal extends Modal {
  private readonly title: string;
  private readonly body: string;
  private readonly confirmLabel: string;
  private readonly resolve: (value: boolean) => void;
  private answered = false;

  constructor(
    app: App,
    title: string,
    body: string,
    confirmLabel: string,
    resolve: (value: boolean) => void,
  ) {
    super(app);
    this.title = title;
    this.body = body;
    this.confirmLabel = confirmLabel;
    this.resolve = resolve;
  }

  onOpen(): void {
    this.titleEl.setText(this.title);
    this.contentEl.createEl('p', { text: this.body });

    const buttons = this.contentEl.createDiv({ cls: 'aob-modal-buttons' });
    const cancel = buttons.createEl('button', { cls: 'aob-button', text: 'Cancelar' });
    cancel.addEventListener('click', () => this.finish(false));
    const confirm = buttons.createEl('button', {
      cls: 'aob-button is-danger',
      text: this.confirmLabel,
    });
    confirm.addEventListener('click', () => this.finish(true));
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.answered) this.resolve(false);
  }

  private finish(value: boolean): void {
    this.answered = true;
    this.resolve(value);
    this.close();
  }
}

class CreateCardModal extends Modal {
  private readonly onSubmit: (
    title: string,
    state: CardState,
    feature: string,
    workType: WorkType,
  ) => void;
  private titleValue = '';
  private stateValue: CardState = '1.not_started';
  private featureValue = '';
  private workTypeValue: WorkType = 'implementation';

  constructor(
    app: App,
    onSubmit: (title: string, state: CardState, feature: string, workType: WorkType) => void,
  ) {
    super(app);
    this.onSubmit = onSubmit;
  }

  onOpen(): void {
    this.titleEl.setText('Novo card');
    this.contentEl.createEl('p', {
      cls: 'aob-hint',
      text: 'O card nasce de `templates/card/{tipo}.md`, com o frontmatter do template preservado e preenchido para a pasta escolhida.',
    });

    const titleField = this.contentEl.createDiv({ cls: 'aob-form-row' });
    titleField.createEl('label', { cls: 'aob-form-label', text: 'Título' });
    const titleInput = titleField.createEl('input', {
      cls: 'aob-input aob-input-wide',
      type: 'text',
    });
    titleInput.placeholder = 'nome do card';
    titleInput.value = this.titleValue;
    titleInput.addEventListener('input', () => {
      this.titleValue = titleInput.value;
    });

    const stateField = this.contentEl.createDiv({ cls: 'aob-form-row' });
    stateField.createEl('label', { cls: 'aob-form-label', text: 'Pasta' });
    const stateSelect = stateField.createEl('select', { cls: 'aob-select' });
    for (const state of CREATABLE_STATES) stateSelect.createEl('option', { value: state, text: stateWithFolder(state) });
    stateSelect.value = this.stateValue;
    stateSelect.addEventListener('change', () => {
      this.stateValue = stateSelect.value as CardState;
    });

    const typeField = this.contentEl.createDiv({ cls: 'aob-form-row' });
    typeField.createEl('label', { cls: 'aob-form-label', text: 'Tipo' });
    const typeSelect = typeField.createEl('select', { cls: 'aob-select' });
    for (const workType of WORK_TYPES) {
      typeSelect.createEl('option', { value: workType, text: workType });
    }
    typeSelect.value = this.workTypeValue;
    typeSelect.addEventListener('change', () => {
      this.workTypeValue = typeSelect.value as WorkType;
    });

    const featureField = this.contentEl.createDiv({ cls: 'aob-form-row' });
    featureField.createEl('label', { cls: 'aob-form-label', text: 'Feature (opcional)' });
    const featureInput = featureField.createEl('input', {
      cls: 'aob-input aob-input-wide',
      type: 'text',
    });
    featureInput.placeholder = 'slug-da-feature';
    featureInput.value = this.featureValue;
    featureInput.addEventListener('input', () => {
      this.featureValue = featureInput.value;
    });

    const submit = (): void => {
      this.onSubmit(this.titleValue, this.stateValue, this.featureValue, this.workTypeValue);
      this.close();
    };

    titleInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') submit();
    });
    featureInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') submit();
    });

    const buttons = this.contentEl.createDiv({ cls: 'aob-modal-buttons' });
    const cancel = buttons.createEl('button', { cls: 'aob-button', text: 'Cancelar' });
    cancel.addEventListener('click', () => this.close());
    const create = buttons.createEl('button', { cls: 'aob-button is-primary', text: 'Criar' });
    create.addEventListener('click', submit);

    window.setTimeout(() => titleInput.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
