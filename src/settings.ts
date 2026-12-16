import { App, Notice, PluginSettingTab, Setting, type Plugin } from 'obsidian';
import * as os from 'os';
import { validateActions, type CopyAction } from './shared/actions';
import { addUniquePath } from './shared/paths';
import { emptyFilterRules, type FilterRules } from './shared/filters';

declare const require: (id: string) => unknown;

type PathListKey = 'roots' | 'extraProjects' | 'excludedPaths';
type FolderPicker = (title: string) => Promise<string | null>;

interface OpenDialogResult {
  canceled: boolean;
  filePaths: string[];
}

interface ElectronWithRemote {
  remote?: {
    dialog?: {
      showOpenDialog?: (options: { title: string; properties: string[] }) => Promise<OpenDialogResult>;
    };
  };
}

export interface DashboardSettings {
  roots: string[];
  extraProjects: string[];
  excludedPaths: string[];
  defaultOwner: string;
  actionsJson: string;
  filters: FilterRules;
}

export const DEFAULT_ACTIONS_JSON = JSON.stringify(
  [
    { id: 'start-card', label: 'iniciar o card', states: ['1.not_started'], text: '/start-card "{{path}}"' },
    { id: 'work-on-card', label: 'trabalhar no card', states: ['2.in_progress'], text: '/work-on-card "{{path}}"' },
    { id: 'complete-card', label: 'concluir o card', states: ['3.in_review'], text: '/complete-card "{{path}}"' },
    {
      id: 'copy-pr',
      label: 'nome e link do PR',
      states: ['0.backlog', '1.not_started', '2.in_progress', '3.in_review', '4.done', '5.archived'],
      onlyWithPr: true,
      text: '{{pr}} -> {{pr_url}}',
    },
  ],
  null,
  2,
);

export const DEFAULT_SETTINGS: DashboardSettings = {
  roots: [],
  extraProjects: [],
  excludedPaths: [],
  defaultOwner: '',
  actionsJson: DEFAULT_ACTIONS_JSON,
  filters: emptyFilterRules(),
};

export interface SettingsHost extends Plugin {
  settings: DashboardSettings;
  saveSettings(): Promise<void>;
  saveFilters(): Promise<void>;
  refreshViews(): void;
  refreshNoteBars(): void;
}

export function parseLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

export function parseActionSettings(json: string): { actions: CopyAction[]; errors: string[] } {
  if (json.trim() === '') return { actions: [], errors: [] };
  try {
    const parsed: unknown = JSON.parse(json);
    return validateActions(parsed);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { actions: [], errors: [`JSON inválido: ${message}`] };
  }
}

export class DashboardSettingTab extends PluginSettingTab {
  private readonly host: SettingsHost;

  constructor(app: App, host: SettingsHost) {
    super(app, host);
    this.host = host;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl('h2', { text: 'Dashboard do Agent Obsidian' });
    containerEl.createEl('p', {
      text: 'Com `condensed memory/projects/index.json` no vault, gerado por `index_projects.py` a partir destas listas, o painel de Projetos lista as pastas do índice. Sem índice, as raízes são varridas apenas nos filhos diretos e só entram pastas com `.agent_obsidian`.',
    });

    const picker = nativeFolderPicker();
    this.renderPathList(containerEl, picker, 'roots', 'Raízes', 'Pastas cujos filhos diretos são projetos.');
    this.renderPathList(
      containerEl,
      picker,
      'extraProjects',
      'Projetos incluídos manualmente',
      'Projetos fora das raízes.',
    );
    this.renderPathList(containerEl, picker, 'excludedPaths', 'Projetos ignorados', 'Pastas que ficam fora do painel.');

    new Setting(containerEl)
      .setName('Owner padrão')
      .setDesc('Login do GitHub gravado em `owner:` nos cards criados pelo dashboard. Vazio deixa o campo vazio.')
      .addText((text) =>
        text
          .setPlaceholder('seu-login')
          .setValue(this.host.settings.defaultOwner)
          .onChange(async (value) => {
            this.host.settings.defaultOwner = value.trim();
            await this.host.saveSettings();
          }),
      );

    containerEl.createEl('h3', { text: 'Ações de copiar' });
    containerEl.createEl('p', {
      text: 'Lista JSON. Campos: id, label, states, text e onlyWithPr. Placeholders: {{path}} (caminho absoluto do card em formato posix), {{name}}, {{link}}, {{wikilink}}, {{pr}}, {{pr_url}}, {{project}}, {{feature}}, {{branch}}. O botão sempre mostra o verbo "Copiar".',
    });

    const errorsEl = containerEl.createDiv({ cls: 'aob-settings-errors' });

    const renderErrors = (errors: string[]): void => {
      errorsEl.empty();
      if (errors.length === 0) return;
      errorsEl.createEl('strong', { text: 'Configuração com erro:' });
      const list = errorsEl.createEl('ul');
      for (const error of errors) list.createEl('li', { text: error });
    };

    renderErrors(parseActionSettings(this.host.settings.actionsJson).errors);

    new Setting(containerEl).addTextArea((text) => {
      text.inputEl.rows = 14;
      text.inputEl.addClass('aob-settings-actions');
      text.setValue(this.host.settings.actionsJson).onChange(async (value) => {
        this.host.settings.actionsJson = value;
        renderErrors(parseActionSettings(value).errors);
        await this.host.saveSettings();
      });
    });
  }

  private renderPathList(
    containerEl: HTMLElement,
    picker: FolderPicker | null,
    key: PathListKey,
    name: string,
    description: string,
  ): void {
    const setting = new Setting(containerEl).setName(name).setDesc(description);
    const listEl = containerEl.createDiv({ cls: 'aob-path-list' });

    const save = async (paths: string[]): Promise<void> => {
      this.host.settings[key] = paths;
      await this.host.saveSettings();
      renderEntries();
    };

    const add = async (candidate: string): Promise<boolean> => {
      const next = addUniquePath(this.host.settings[key], candidate, os.homedir());
      if (next === null) {
        if (candidate.trim() !== '') new Notice(`Pasta já está na lista: ${candidate.trim()}`);
        return false;
      }
      await save(next);
      return true;
    };

    const renderEntries = (): void => {
      listEl.empty();
      const paths = this.host.settings[key];
      if (paths.length === 0) {
        listEl.createDiv({ cls: 'setting-item-description', text: 'Nenhuma pasta.' });
        return;
      }
      paths.forEach((path, index) => {
        new Setting(listEl).setName(path).addExtraButton((button) =>
          button
            .setIcon('x')
            .setTooltip('Remover')
            .onClick(() => void save(paths.filter((_, position) => position !== index))),
        );
      });
    };

    if (picker !== null) {
      setting.addButton((button) =>
        button.setButtonText('Adicionar pasta…').onClick(async () => {
          const chosen = await picker(name);
          if (chosen !== null) await add(chosen);
        }),
      );
    } else {
      let draft = '';
      let clearDraft = (): void => undefined;
      setting.addText((text) => {
        text.setPlaceholder('C:\\Users\\voce\\workspace').onChange((value) => {
          draft = value;
        });
        clearDraft = () => {
          draft = '';
          text.setValue('');
        };
      });
      setting.addButton((button) =>
        button.setButtonText('Adicionar').onClick(async () => {
          if (await add(draft)) clearDraft();
        }),
      );
    }

    renderEntries();
  }
}

function nativeFolderPicker(): FolderPicker | null {
  let dialog: NonNullable<ElectronWithRemote['remote']>['dialog'];
  try {
    dialog = (require('electron') as ElectronWithRemote).remote?.dialog;
  } catch {
    return null;
  }
  const showOpenDialog = dialog?.showOpenDialog;
  if (typeof showOpenDialog !== 'function') return null;

  return async (title) => {
    const result = await showOpenDialog.call(dialog, { title, properties: ['openDirectory'] });
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
  };
}
