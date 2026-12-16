import { Plugin } from 'obsidian';
import {
  DEFAULT_SETTINGS,
  DashboardSettingTab,
  parseLines,
  type DashboardSettings,
  type SettingsHost,
} from './settings';
import { parseFilterRules } from './shared/filters';
import { CardNoteBars } from './views/cardNoteBar';
import { DashboardView, VIEW_TYPE_DASHBOARD } from './views/dashboardView';

export default class AgentDashboardPlugin extends Plugin implements SettingsHost {
  settings: DashboardSettings = { ...DEFAULT_SETTINGS, filters: parseFilterRules(null) };

  private refreshHandle: number | null = null;
  private noteBars: CardNoteBars | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(VIEW_TYPE_DASHBOARD, (leaf) => new DashboardView(leaf, this));
    this.registerCardNoteActions();

    this.addRibbonIcon('layout-dashboard', 'Abrir dashboard do Agent Obsidian', () => {
      void this.activateView();
    });

    this.addCommand({
      id: 'open-dashboard',
      name: 'Abrir dashboard',
      callback: () => void this.activateView(),
    });

    this.addCommand({
      id: 'refresh-dashboard',
      name: 'Atualizar dashboard',
      checkCallback: (checking) => {
        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_DASHBOARD);
        if (leaves.length === 0) return false;
        if (!checking) this.refreshViews();
        return true;
      },
    });

    this.addSettingTab(new DashboardSettingTab(this.app, this));
  }

  onunload(): void {
    if (this.refreshHandle !== null) window.clearTimeout(this.refreshHandle);
    this.noteBars?.removeAll();
  }

  refreshNoteBars(): void {
    this.noteBars?.refresh();
  }

  private registerCardNoteActions(): void {
    const noteBars = new CardNoteBars(this.app, () => this.openDashboard());
    this.noteBars = noteBars;
    const refresh = (): void => noteBars.refresh();
    const workspace = this.app.workspace;

    this.registerEvent(workspace.on('file-open', refresh));
    this.registerEvent(workspace.on('layout-change', refresh));
    this.registerEvent(workspace.on('active-leaf-change', refresh));
    this.registerEvent(
      workspace.on('file-menu', (menu, file) => this.openDashboard()?.addCardMenuItems(menu, file.path)),
    );
    workspace.onLayoutReady(refresh);
  }

  private openDashboard(): DashboardView | null {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DASHBOARD)) {
      if (leaf.view instanceof DashboardView && leaf.view.isServing()) return leaf.view;
    }
    return null;
  }

  async loadSettings(): Promise<void> {
    const stored = ((await this.loadData()) ?? {}) as Partial<DashboardSettings>;

    this.settings = {
      roots: Array.isArray(stored.roots) ? stored.roots.filter((entry) => typeof entry === 'string') : [],
      extraProjects: Array.isArray(stored.extraProjects)
        ? stored.extraProjects.filter((entry) => typeof entry === 'string')
        : [],
      excludedPaths: Array.isArray(stored.excludedPaths)
        ? stored.excludedPaths.filter((entry) => typeof entry === 'string')
        : [],
      defaultOwner: typeof stored.defaultOwner === 'string' ? stored.defaultOwner.trim() : '',
      actionsJson:
        typeof stored.actionsJson === 'string' ? stored.actionsJson : DEFAULT_SETTINGS.actionsJson,
      filters: parseFilterRules(stored.filters),
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.scheduleRefreshViews();
  }

  async saveFilters(): Promise<void> {
    await this.saveData(this.settings);
  }

  refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_DASHBOARD)) {
      if (leaf.view instanceof DashboardView) void leaf.view.refresh();
    }
  }

  private scheduleRefreshViews(): void {
    if (this.refreshHandle !== null) window.clearTimeout(this.refreshHandle);
    this.refreshHandle = window.setTimeout(() => {
      this.refreshHandle = null;
      this.refreshViews();
    }, 800);
  }

  private async activateView(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_DASHBOARD);
    if (existing.length > 0) {
      await this.app.workspace.revealLeaf(existing[0]);
      return;
    }

    const leaf = this.app.workspace.getLeaf(true);
    await leaf.setViewState({ type: VIEW_TYPE_DASHBOARD, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }
}

export { parseLines };
