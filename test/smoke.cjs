const fs = require('fs');
const path = require('path');
const Module = require('module');
const yaml = require('js-yaml');
const { JSDOM } = require('jsdom');

const PLUGIN_DIR = path.resolve(__dirname, '..');
const VAULT = process.env.AOB_VAULT ? path.resolve(process.env.AOB_VAULT) : '';

if (VAULT === '' || !fs.existsSync(path.join(VAULT, 'board'))) {
  console.log(
    '\nSmoke test ignorado: defina AOB_VAULT apontando para um vault do Agent Obsidian',
  );
  console.log('(o diretório precisa ter uma pasta `board/` com cards).\n');
  process.exit(0);
}

let passed = 0;
const failures = [];
const skipped = [];

function skip(name, reason) {
  skipped.push(`${name} — ${reason}`);
}

function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    return;
  }
  failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

function equal(name, actual, expected) {
  check(name, actual === expected, `esperado ${expected}, obtido ${actual}`);
}

const dom = new JSDOM('<!doctype html><html><body></body></html>');
const { window } = dom;
global.window = window;
global.document = window.document;
global.Element = window.Element;
global.HTMLElement = window.HTMLElement;
global.HTMLInputElement = window.HTMLInputElement;
global.Node = window.Node;
global.navigator = window.navigator;
global.Event = window.Event;

const clipboard = [];
Object.defineProperty(window.navigator, 'clipboard', {
  value: { writeText: async (text) => { clipboard.push(text); } },
  configurable: true,
});

const proto = window.Element.prototype;

function applyOptions(element, options) {
  if (!options) return element;
  if (typeof options === 'string') {
    element.className = options;
    return element;
  }
  if (options.cls) {
    element.className = Array.isArray(options.cls) ? options.cls.join(' ') : options.cls;
  }
  if (options.text !== undefined) element.textContent = options.text;
  if (options.type !== undefined) element.setAttribute('type', options.type);
  if (options.href !== undefined) element.setAttribute('href', options.href);
  if (options.value !== undefined) element.value = options.value;
  if (options.attr) {
    for (const [key, value] of Object.entries(options.attr)) element.setAttribute(key, value);
  }
  return element;
}

proto.createEl = function createEl(tag, options, callback) {
  const element = document.createElement(tag);
  applyOptions(element, options);
  this.appendChild(element);
  if (typeof callback === 'function') callback(element);
  return element;
};
proto.createDiv = function createDiv(options, callback) {
  return this.createEl('div', options, callback);
};
proto.createSpan = function createSpan(options, callback) {
  return this.createEl('span', options, callback);
};
proto.empty = function empty() {
  while (this.firstChild) this.removeChild(this.firstChild);
};
proto.addClass = function addClass(...values) {
  for (const value of values) {
    for (const cls of String(value).split(/\s+/).filter(Boolean)) this.classList.add(cls);
  }
};
proto.removeClass = function removeClass(...values) {
  for (const value of values) {
    for (const cls of String(value).split(/\s+/).filter(Boolean)) this.classList.remove(cls);
  }
};
proto.toggleClass = function toggleClass(cls, value) {
  this.classList.toggle(cls, value);
};
proto.setText = function setText(text) {
  this.textContent = text;
};
proto.getText = function getText() {
  return this.textContent;
};

class TAbstractFile {
  constructor(filePath) {
    this.path = filePath;
    this.name = filePath.split('/').pop();
    this.basename = this.name.replace(/\.md$/, '');
    this.extension = this.name.includes('.') ? this.name.split('.').pop() : '';
  }
}

class TFile extends TAbstractFile {
  constructor(filePath, stat) {
    super(filePath);
    this.stat = stat;
  }
}

class TFolder extends TAbstractFile {
  constructor(filePath) {
    super(filePath);
    this.children = [];
  }
}

const notices = [];
const opened = [];
const openLeaves = [];
const rootSplit = { kind: 'root' };
const menus = [];
let splits = 0;
let currentApp = null;

class WorkspaceLeaf {
  constructor(app) {
    this.app = app;
    this.view = null;
    this.openedPath = null;
    openLeaves.push(this);
  }
  async setViewState() {}
  async openFile(file) {
    opened.push(file.path);
    this.openedPath = file.path;
  }
  getRoot() {
    return rootSplit;
  }
  detach() {
    openLeaves.splice(openLeaves.indexOf(this), 1);
  }
}

class MenuItem {
  constructor() {
    this.title = '';
    this.disabled = false;
    this.isLabel = false;
    this.callback = null;
  }
  setTitle(title) {
    this.title = title;
    return this;
  }
  setIcon() {
    return this;
  }
  setIsLabel(isLabel) {
    this.isLabel = isLabel;
    return this;
  }
  setDisabled(disabled) {
    this.disabled = disabled;
    return this;
  }
  setSection() {
    return this;
  }
  onClick(callback) {
    this.callback = callback;
    return this;
  }
}

class Menu {
  constructor() {
    this.items = [];
    menus.push(this);
  }
  addItem(callback) {
    const item = new MenuItem();
    callback(item);
    this.items.push(item);
    return this;
  }
  addSeparator() {
    return this;
  }
  showAtMouseEvent() {
    return this;
  }
  showAtPosition() {
    return this;
  }
}

class ItemView {
  constructor(leaf) {
    this.leaf = leaf;
    this.app = leaf.app;
    this.containerEl = document.createElement('div');
    this.contentEl = document.createElement('div');
    this.containerEl.appendChild(this.contentEl);
  }
  registerEvent(reference) {
    return reference;
  }
  registerDomEvent(target, type, handler) {
    target.addEventListener(type, handler);
  }
}

class Plugin {
  constructor(app, manifest) {
    this.app = app;
    this.manifest = manifest ?? {};
  }
  addRibbonIcon() {
    return document.createElement('div');
  }
  addCommand() {}
  registerView() {}
  registerEvent(reference) {
    return reference;
  }
  addSettingTab() {}
  async loadData() {
    return null;
  }
  async saveData() {}
}

class PluginSettingTab {
  constructor(app, plugin) {
    this.app = app;
    this.plugin = plugin;
    this.containerEl = document.createElement('div');
  }
}

class Setting {
  constructor(containerEl) {
    this.settingEl = document.createElement('div');
    containerEl.appendChild(this.settingEl);
  }
  setName() {
    return this;
  }
  setDesc() {
    return this;
  }
  addTextArea(callback) {
    const inputEl = document.createElement('textarea');
    this.settingEl.appendChild(inputEl);
    callback({
      inputEl,
      setValue(value) {
        inputEl.value = value;
        return this;
      },
      setPlaceholder() {
        return this;
      },
      onChange(handler) {
        inputEl.addEventListener('change', () => handler(inputEl.value));
        return this;
      },
    });
    return this;
  }
}

class Modal {
  constructor(app) {
    this.app = app;
    this.titleEl = document.createElement('div');
    this.contentEl = document.createElement('div');
  }
  open() {}
  close() {}
}

const fakeObsidian = {
  Plugin,
  ItemView,
  PluginSettingTab,
  Setting,
  Modal,
  Menu,
  Notice: class {
    constructor(message) {
      notices.push(message);
    }
  },
  TAbstractFile,
  TFile,
  TFolder,
  WorkspaceLeaf,
  Platform: { isDesktopApp: true },
  setIcon: (element) => element,
  normalizePath: (value) => value.replace(/\\/g, '/').replace(/\/+/g, '/'),
};

function buildVault() {
  const byPath = new Map();
  const directories = [];

  const register = (relativePath, stat) => {
    const file = new TFile(relativePath, stat);
    byPath.set(relativePath, file);
    return file;
  };

  const walk = (absoluteDir, relativeDir) => {
    for (const entry of fs.readdirSync(absoluteDir, { withFileTypes: true })) {
      if (entry.name === '.obsidian' || entry.name === 'node_modules') continue;
      const absolute = path.join(absoluteDir, entry.name);
      const relative = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`;
      if (entry.isDirectory()) {
        directories.push(relative);
        walk(absolute, relative);
        continue;
      }
      const stat = fs.statSync(absolute);
      register(relative, { mtime: Math.floor(stat.mtimeMs), ctime: 0, size: stat.size, type: 'file' });
    }
  };

  for (const root of ['board', 'condensed memory', 'resources']) {
    const absolute = path.join(VAULT, root);
    if (fs.existsSync(absolute)) walk(absolute, root);
  }

  const folders = new Map();
  const folderFor = (relativeDir) => {
    if (folders.has(relativeDir)) return folders.get(relativeDir);
    const folder = new TFolder(relativeDir);
    folders.set(relativeDir, folder);
    return folder;
  };

  const linkFolders = (segments) => {
    let parentPath = '';
    for (const segment of segments) {
      const childPath = parentPath === '' ? segment : `${parentPath}/${segment}`;
      const parent = parentPath === '' ? { children: [] } : folderFor(parentPath);
      const child = folderFor(childPath);
      if (!parent.children.includes(child)) parent.children.push(child);
      parentPath = childPath;
    }
  };

  for (const directory of directories) linkFolders(directory.split('/'));
  for (const [relativePath, file] of byPath) {
    const segments = relativePath.split('/').slice(0, -1);
    linkFolders(segments);
    folderFor(segments.join('/')).children.push(file);
  }

  const rootEntry = { children: [...folders.values()].filter((folder) => !folder.path.includes('/')) };

  return {
    byPath,
    folders,
    rootEntry,
  };
}

const vaultData = buildVault();
const vaultHandlers = new Map();
const overrides = new Map();

function readContent(relativePath) {
  if (overrides.has(relativePath)) return overrides.get(relativePath);
  const absolute = path.join(VAULT, ...relativePath.split('/'));
  if (!fs.existsSync(absolute)) return null;
  return fs.readFileSync(absolute, 'utf8');
}

const vault = {
  getName: () => 'agent_obsidian',
  adapter: {
    getBasePath: () => VAULT,
    stat: async (relativePath) => {
      const absolute = path.join(VAULT, ...relativePath.split('/'));
      if (!fs.existsSync(absolute)) {
        return { mtime: Date.now(), ctime: 0, size: 10, type: 'file' };
      }
      const stat = fs.statSync(absolute);
      return { mtime: Math.floor(stat.mtimeMs), ctime: 0, size: stat.size, type: 'file' };
    },
  },
  getAbstractFileByPath: (relativePath) => vaultData.byPath.get(relativePath) ?? vaultData.folders.get(relativePath) ?? null,
  getFiles: () => [...vaultData.byPath.values()],
  cachedRead: async (file) => {
    const text = readContent(file.path);
    if (text !== null) return text;
    return [
      '---',
      'status: In Progress',
      'pr_url: https://github.com/org/repo/pull/1',
      '---',
      '',
      '### Descrição',
      'card criado pelo harness',
      '',
      '### Tarefas',
      '- [ ] uma tarefa',
      '',
    ].join('\n');
  },
  getConfig: (key) => (key === 'attachmentFolderPath' ? 'resources' : null),
  on: (event, handler) => {
    const handlers = vaultHandlers.get(event) ?? [];
    handlers.push(handler);
    vaultHandlers.set(event, handlers);
    return { event };
  },
  offref: () => {},
  emit: (event, payload) => {
    for (const handler of vaultHandlers.get(event) ?? []) handler(payload);
  },
};

function parseFrontmatter(relativePath) {
  const text = readContent(relativePath);
  if (text === null) return undefined;
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return undefined;
  try {
    return yaml.load(match[1]) ?? undefined;
  } catch {
    return undefined;
  }
}

const COMMAND_BY_STATE = {
  '2.in_progress': 'work-on-card',
  '1.not_started': 'start-card',
  '3.in_review': 'complete-card',
};
const STATE_PREFERENCE = [...Object.keys(COMMAND_BY_STATE), '0.backlog', '4.done', '5.archived'];
const VALID_PR_URL = /^https:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/\d+$/;

function boardCards() {
  const cards = [...vaultData.byPath.values()]
    .filter((file) => file.path.startsWith('board/') && file.extension === 'md')
    .map((file) => {
      const frontmatter = parseFrontmatter(file.path) ?? {};
      return {
        path: file.path,
        title: file.basename,
        state: file.path.split('/')[1],
        repo: normalizeRepo(frontmatter.repo),
        hasPr: VALID_PR_URL.test(String(frontmatter.pr_url ?? '').trim()),
      };
    });
  return cards.filter((card) => cards.filter((other) => other.title === card.title).length === 1);
}

function normalizeRepo(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^git@([^:]+):/, '$1/')
    .replace(/^https?:\/\//, '')
    .replace(/\.git$/, '');
}

function readJson(absolutePath) {
  try {
    return JSON.parse(fs.readFileSync(absolutePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function cardsWithIndexedProject() {
  const index = readJson(path.join(VAULT, 'condensed memory', 'projects', 'index.json')) ?? [];
  return boardCards().flatMap((card) => {
    const projects = index.filter((project) => card.repo !== '' && normalizeRepo(project.repo) === card.repo);
    if (projects.length !== 1 || !fs.existsSync(projects[0].path)) return [];
    const statePath = path.join(projects[0].path, '.agent_obsidian');
    const state = readJson(statePath);
    return [
      {
        ...card,
        folderMatchesRepo: path.basename(projects[0].path).toLowerCase() === card.repo.split('/').pop(),
        hasStateFile: fs.existsSync(statePath),
        acceptsActivation:
          state !== null &&
          path.resolve(String(state.vault_path)) === VAULT &&
          state.current_card?.name !== card.title,
      },
    ];
  });
}

const app = {
  vault,
  metadataCache: { getFileCache: (file) => ({ frontmatter: parseFrontmatter(file.path) }) },
  workspace: {
    rootSplit,
    getLeavesOfType: (type) => openLeaves.filter((leaf) => leaf.view !== null && leaf.view.getViewType() === type),
    getLeaf: () => new WorkspaceLeaf(app),
    createLeafBySplit: () => {
      splits += 1;
      return new WorkspaceLeaf(app);
    },
    iterateAllLeaves: (callback) => {
      for (const leaf of [...openLeaves]) callback(leaf);
    },
    on: (event) => ({ event }),
    onLayoutReady: (callback) => callback(),
  },
};
currentApp = app;

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'obsidian') return fakeObsidian;
  return originalLoad.call(this, request, parent, isMain);
};
const pluginModule = require(path.join(PLUGIN_DIR, 'main.js'));
Module._load = originalLoad;

const PluginClass = pluginModule.default ?? pluginModule;
check('main.js exporta uma classe de plugin', typeof PluginClass === 'function');

const bundle = fs.readFileSync(path.join(PLUGIN_DIR, 'main.js'), 'utf8');
const packageJson = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'package.json'), 'utf8'));

check('AG1: sem dependência de runtime', packageJson.dependencies === undefined);
check('AG2: sem requestUrl', !bundle.includes('requestUrl'));
check('AG2: sem fetch(', !/\bfetch\s*\(/.test(bundle));
check('AG2: sem XMLHttpRequest', !bundle.includes('XMLHttpRequest'));
check('AG3: sem child_process', !bundle.includes('child_process'));
check('AG3: sem execSync', !bundle.includes('execSync'));
check('AG3: sem spawnSync', !bundle.includes('spawnSync'));
check(
  'AG4: sem nome de agente no bundle',
  !/claude|gemini|copilot|openai|anthropic/i.test(bundle),
);

async function main() {
  const plugin = new PluginClass(app, {});
  const registered = {};
  plugin.registerView = (type, factory) => {
    registered[type] = factory;
  };
  await plugin.onload();

  check('view registrada', typeof registered['aob-dashboard'] === 'function');

  plugin.settings.roots = [path.dirname(VAULT)];
  plugin.settings.extraProjects = [];
  plugin.settings.excludedPaths = [];

  const leaf = new WorkspaceLeaf(app);
  const view = registered['aob-dashboard'](leaf);
  leaf.view = view;
  await view.onOpen();
  document.body.appendChild(view.containerEl);

  const stateFolders = fs
    .readdirSync(path.join(VAULT, 'board'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const expectedCards = (() => {
    let count = 0;
    const countDir = (dir, depth) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (depth < 2) countDir(path.join(dir, entry.name), depth + 1);
          continue;
        }
        if (entry.name.endsWith('.md')) count += 1;
      }
    };
    for (const state of stateFolders) countDir(path.join(VAULT, 'board', state), 1);
    return count;
  })();

  const homeState = STATE_PREFERENCE.find((state) => boardCards().some((card) => card.state === state));
  if (homeState === undefined || boardCards().length < 2) {
    throw new Error('o smoke precisa de um board com pelo menos dois cards de títulos diferentes');
  }
  const homeCard = boardCards().find((card) => card.state === homeState);

  const expectedActiveCard = (
    JSON.parse(fs.readFileSync(path.join(VAULT, '.agent_obsidian'), 'utf8').replace(/^\uFEFF/, ''))
      .current_card?.name ?? ''
  );

  equal('colunas = pastas de estado', view.contentEl.querySelectorAll('.aob-column').length, stateFolders.length);
  equal('tiles = cards do board', view.contentEl.querySelectorAll('.aob-card').length, expectedCards);
  equal('três abas', view.contentEl.querySelectorAll('.aob-tab').length, 3);

  const kanbanBefore = view.contentEl.querySelectorAll('.aob-card').length;

  const projectsTab = [...view.contentEl.querySelectorAll('.aob-tab')].find(
    (button) => button.textContent === 'Projetos',
  );
  projectsTab.click();
  const projectRows = view.contentEl.querySelectorAll('.aob-table tbody tr').length;
  check('painel de projetos lista os projetos encontrados', projectRows >= 1, `linhas: ${projectRows}`);
  check(
    'painel de projetos mostra o projeto do vault',
    view.contentEl.textContent.includes(path.basename(VAULT)),
  );
  if (expectedActiveCard === '') skip('card ativo no painel', 'o vault está sem current_card');
  else {
    check(
      'painel de projetos mostra o card ativo',
      view.contentEl.textContent.includes(expectedActiveCard),
      `esperado: ${expectedActiveCard}`,
    );
  }

  const boardTab = [...view.contentEl.querySelectorAll('.aob-tab')].find(
    (button) => button.textContent === 'Kanban',
  );
  boardTab.click();
  equal('kanban restaurado', view.contentEl.querySelectorAll('.aob-card').length, kanbanBefore);

  const stateLabelOf = (state) =>
    view.contentEl.querySelector(`.aob-column-name[data-state="${state}"]`)?.textContent ?? '';
  const homeLabel = stateLabelOf(homeState);
  check(`coluna ${homeState} existe`, homeLabel !== '');

  const tick = () => new Promise((resolve) => window.setTimeout(resolve, 10));
  const tileTitled = (title) =>
    [...view.contentEl.querySelectorAll('.aob-card')].find(
      (tile) => tile.querySelector('.aob-card-title')?.textContent === title,
    );
  const openTileMenu = (title) => {
    tileTitled(title).querySelector('.aob-card-menu').click();
    return menus[menus.length - 1];
  };
  const copyItems = (menu) => menu.items.filter((item) => item.title.startsWith('Copiar para colar no agente — '));
  const itemTitled = (menu, pattern) => menu.items.find((item) => pattern.test(item.title));

  const firstTitle = homeCard.title;
  tileTitled(firstTitle).click();
  await tick();
  check('painel lateral não existe mais', view.contentEl.querySelector('.aob-aside') === null);
  equal('clicar no card divide a tela uma vez', splits, 1);
  const besideLeaf = openLeaves.find((candidate) => candidate.openedPath?.endsWith(`/${firstTitle}.md`));
  check('a nota do card abre na aba dividida', besideLeaf !== undefined && besideLeaf !== leaf, JSON.stringify(opened));
  check('card clicado fica destacado', tileTitled(firstTitle)?.classList.contains('is-selected') === true);

  const otherTile = [...view.contentEl.querySelectorAll('.aob-card')].find(
    (tile) => tile.querySelector('.aob-card-title')?.textContent !== firstTitle,
  );
  otherTile.click();
  await tick();
  equal('segundo clique reaproveita a mesma aba', splits, 1);
  check('segundo card abre na aba já dividida', besideLeaf?.openedPath?.endsWith(`/${otherTile.querySelector('.aob-card-title').textContent}.md`) === true, besideLeaf?.openedPath);
  besideLeaf?.detach();
  tileTitled(firstTitle).click();
  await tick();
  equal('aba fechada pelo usuário é recriada no próximo clique', splits, 2);

  const menusBefore = menus.length;
  const contextEvent = new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  tileTitled(firstTitle).dispatchEvent(contextEvent);
  check('botão direito no card abre o menu', menus.length === menusBefore + 1 && contextEvent.defaultPrevented);

  const cardMenu = openTileMenu(firstTitle);
  equal('menu do card começa com Abrir ao lado', cardMenu.items[0]?.title, 'Abrir ao lado');
  const moveLabel = cardMenu.items.find((item) => item.title === 'Mover para…');
  check('menu tem o título Mover para…', moveLabel !== undefined && moveLabel.isLabel);
  check('menu não oferece mover para o estado atual', !cardMenu.items.some((item) => item.title === homeLabel));
  const otherLabels = stateFolders.filter((state) => state !== homeState).map(stateLabelOf);
  check('menu oferece mover para os outros estados', otherLabels.every((label) => cardMenu.items.some((item) => item.title === label)), JSON.stringify(otherLabels));
  const copies = copyItems(cardMenu);
  const homeCommand = COMMAND_BY_STATE[homeState];
  if (homeCommand === undefined) skip('copiar o comando do card', 'nenhum card em estado com comando de fluxo');
  else {
    check('ação de copiar aparece no menu', copies.length > 0);
    copies[0]?.callback();
    await tick();
    equal('clipboard recebeu um texto', clipboard.length, 1);
    equal(
      'texto copiado é o comando do estado com o caminho absoluto do card',
      clipboard[0],
      `/${homeCommand} "${path.join(VAULT, homeCard.path).replace(/\\/g, '/')}"`,
    );
    check('copiar avisa que copiou', notices.some((notice) => String(notice).startsWith('Copiado')));
  }
  check('ação de review removida', copies.every((item) => !/review/i.test(item.title)), JSON.stringify(copies.map((item) => item.title)));
  equal('ação de PR só aparece em card com PR', copies.some((item) => /PR/.test(item.title)), homeCard.hasPr);

  const prCard = boardCards().find((card) => card.hasPr);
  check('há card com pr_url válido no board', prCard !== undefined, 'nenhum card do vault tem pr_url no formato https://host/dono/repo/pull/N');
  if (prCard !== undefined) {
    const prMenu = openTileMenu(prCard.title);
    const prCopy = copyItems(prMenu).find((item) => /PR/.test(item.title));
    check('ação de nome e link do PR aparece em card com PR', prCopy !== undefined, JSON.stringify(prMenu.items.map((item) => item.title)));
    prCopy?.callback();
    await tick();
    const prText = clipboard[clipboard.length - 1] ?? '';
    check('texto do PR segue "título -> url"', /^.+ -> https?:\/\/\S+$/.test(prText), prText);
  }

  if (!boardCards().some((card) => card.title === expectedActiveCard)) skip('card ativo destacado no kanban', 'o current_card do vault não está no board');
  else {
    const activeTitles = [...view.contentEl.querySelectorAll('.aob-card.is-active .aob-card-title')].map((title) => title.textContent);
    check('o current_card do projeto está destacado', activeTitles.includes(expectedActiveCard), `esperado: ${expectedActiveCard}`);
  }

  const newCardButton = [...view.contentEl.querySelectorAll('.aob-button')].find(
    (button) => button.getAttribute('aria-label') === 'Novo card',
  );
  check('botão de novo card existe', newCardButton !== undefined);

  const noteLeafFor = (vaultPath) => {
    const noteLeaf = new WorkspaceLeaf(app);
    const containerEl = document.createElement('div');
    containerEl.appendChild(document.createElement('div')).className = 'view-header';
    const contentEl = containerEl.appendChild(document.createElement('div'));
    contentEl.className = 'view-content';
    noteLeaf.view = { getViewType: () => 'markdown', file: { path: vaultPath }, containerEl, contentEl };
    return noteLeaf;
  };
  const cardNote = noteLeafFor(homeCard.path);
  const otherNote = noteLeafFor('condensed memory/README.md');
  plugin.refreshNoteBars();
  const bar = cardNote.view.containerEl.querySelector('.aob-note-bar');
  check('nota de card ganha a barra de ações', bar !== null);
  check('barra fica entre o cabeçalho e o conteúdo da nota', bar?.nextElementSibling === cardNote.view.contentEl);
  check('nota que não é card fica sem barra', otherNote.view.containerEl.querySelector('.aob-note-bar') === null);
  check('barra mostra o estado do card', bar?.querySelector('.aob-note-bar-state')?.textContent === homeLabel);
  const barCopyButton = bar?.querySelector('.aob-copy-menu') ?? null;
  check('barra tem Mover para…', (bar?.querySelector('.aob-move') ?? null) !== null);
  equal('barra só tem Copiar comando quando há o que copiar', barCopyButton !== null, copies.length > 0);
  if (barCopyButton !== null) {
    barCopyButton.click();
    equal('Copiar comando da barra abre o mesmo menu de cópia', copyItems(menus[menus.length - 1]).length, copies.length);
  }
  plugin.refreshNoteBars();
  equal('atualizar não duplica a barra', cardNote.view.containerEl.querySelectorAll('.aob-note-bar').length, 1);
  cardNote.detach();
  otherNote.detach();

  const listTab = [...view.contentEl.querySelectorAll('.aob-tab')].find(
    (button) => button.textContent === 'Lista',
  );
  listTab.click();
  equal('lista mostra os mesmos cards', view.contentEl.querySelectorAll('.aob-table tbody tr').length, kanbanBefore);

  const searchBox = () => view.contentEl.querySelector('.aob-filters input.aob-search');
  const rowCount = () => view.contentEl.querySelectorAll('.aob-table tbody tr').length;
  const flushSearch = () => new Promise((resolve) => window.setTimeout(resolve, 260));
  const typeSearch = (input, value) => {
    input.value = value;
    input.dispatchEvent(new window.Event('input'));
  };

  const searchInput = searchBox();
  check('campo de busca existe', searchInput !== null);
  searchInput.focus();
  check('campo de busca recebe foco', document.activeElement === searchInput);

  typeSearch(searchInput, 'zzzz');
  await flushSearch();
  equal('busca sem correspondência esvazia a lista', rowCount(), 0);
  check('busca mantém o foco depois de filtrar', document.activeElement === searchInput);
  equal('busca não recria o input', searchBox(), searchInput);

  typeSearch(searchInput, '');
  await flushSearch();
  equal('limpar a busca restaura a lista', rowCount(), kanbanBefore);

  const searchWord = firstTitle.split(/\s+/).reduce((longest, word) => (word.length > longest.length ? word : longest));
  const editedWord = `${searchWord.slice(0, 1)}§${searchWord.slice(1)}`;
  typeSearch(searchInput, searchWord);
  await flushSearch();
  const rowsWithSearch = rowCount();
  check('busca existente encontra cards', rowsWithSearch > 0, `${rowsWithSearch}`);
  check('busca de palavra inteira mantém o foco', document.activeElement === searchInput);

  searchInput.value = editedWord;
  searchInput.setSelectionRange(2, 2);
  searchInput.dispatchEvent(new window.Event('input'));
  await flushSearch();
  equal('edição no meio do texto mantém o valor digitado', searchInput.value, editedWord);
  equal('edição no meio do texto mantém o cursor', searchInput.selectionStart, 2);
  equal('edição no meio do texto mantém o fim da seleção', searchInput.selectionEnd, 2);
  check('edição no meio do texto mantém o foco', document.activeElement === searchInput);
  equal('texto editado é aplicado ao filtro', rowCount(), 0);

  typeSearch(searchInput, searchWord);
  await flushSearch();

  const anchorFor = (key) => view.contentEl.querySelector(`.aob-filter-anchor[data-filter="${key}"]`);
  const filterButton = (key) => anchorFor(key)?.querySelector('.aob-filter-button') ?? null;
  const popoverFor = (key) => anchorFor(key)?.querySelector('.aob-popover') ?? null;
  const openFilter = (key) => {
    if (popoverFor(key) === null) filterButton(key).click();
    return popoverFor(key);
  };
  const pressEscape = () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  const setChecked = (box, checked) => {
    if (box.checked === checked) return;
    box.checked = checked;
    box.dispatchEvent(new window.Event('change'));
  };
  const setStateShown = (state, shown) => {
    const box = openFilter('states').querySelector(`input[data-state="${state}"]`);
    if (box) setChecked(box, shown);
  };
  const setOperator = (key, operator) => {
    const select = openFilter(key).querySelector('.aob-popover-operator');
    select.value = operator;
    select.dispatchEvent(new window.Event('change'));
  };
  const valueBoxes = (key) => [...openFilter(key).querySelectorAll('.aob-popover-list input[type="checkbox"]')];
  const clearFilter = (key) => openFilter(key).querySelector('.aob-popover-clear').click();

  equal(
    'barra tem um botão por filtro (projeto, feature, tipo, owner, origem, estados)',
    view.contentEl.querySelectorAll('.aob-filters .aob-filter-button').length,
    6,
  );
  check('valores dos filtros não ficam expostos na barra', view.contentEl.querySelectorAll('.aob-filters .aob-tag, .aob-filters .aob-chip').length === 0);
  equal('botão de projeto inativo mostra só o nome', filterButton('project').textContent, 'Projeto');
  equal('estados começam todos marcados', filterButton('states').textContent, 'Estados: todos');

  setStateShown(homeState, false);
  equal('busca preservada ao mexer no filtro de estado', searchBox().value, searchWord);
  check('popover de estados continua aberto depois do clique', popoverFor('states') !== null);
  check('botão de estados conta os marcados', /^Estados: \d+ de \d+$/.test(filterButton('states').textContent), filterButton('states').textContent);
  const statesAfterChip = [...view.contentEl.querySelectorAll('.aob-table tbody tr')].map(
    (row) => row.children[2].dataset.state,
  );
  check(
    'busca compõe com o filtro de estado',
    statesAfterChip.every((state) => state !== homeState),
    JSON.stringify(statesAfterChip),
  );
  setStateShown(homeState, true);
  pressEscape();
  check('Escape fecha o popover', popoverFor('states') === null);

  const projectPopover = openFilter('project');
  check('popover de projeto abre', projectPopover !== null);
  const popoverSearch = projectPopover.querySelector('.aob-popover-search');
  const allProjectValues = valueBoxes('project').length;
  check('popover lista os projetos', allProjectValues > 0, `${allProjectValues}`);
  popoverSearch.focus();
  popoverSearch.value = 'zzzz';
  popoverSearch.dispatchEvent(new window.Event('input'));
  equal('busca do popover filtra a lista', valueBoxes('project').length, 0);
  check('busca do popover mantém o foco', document.activeElement === popoverSearch);
  popoverSearch.value = '';
  popoverSearch.dispatchEvent(new window.Event('input'));
  equal('limpar a busca do popover restaura a lista', valueBoxes('project').length, allProjectValues);

  const firstProject = valueBoxes('project')[0];
  setChecked(firstProject, true);
  check('popover continua aberto ao marcar um valor', popoverFor('project') !== null);
  check('busca do popover não é recriada ao marcar', popoverFor('project').querySelector('.aob-popover-search') === popoverSearch);
  check('botão de projeto fica destacado', filterButton('project').classList.contains('is-active'));
  check('botão de projeto resume o valor', /^Projeto: /.test(filterButton('project').textContent), filterButton('project').textContent);
  if (valueBoxes('project').length > 1) {
    setChecked(valueBoxes('project')[1], true);
    equal('botão de projeto conta os selecionados', filterButton('project').textContent, 'Projeto: 2 selecionados');
  }
  clearFilter('project');
  equal('Limpar zera o filtro de projeto', filterButton('project').textContent, 'Projeto');

  setOperator('project', 'isEmpty');
  check('Está vazio esconde a lista de valores', popoverFor('project').querySelector('.aob-popover-list').classList.contains('aob-hidden'));
  equal('botão de projeto mostra está vazio', filterButton('project').textContent, 'Projeto: está vazio');
  equal('busca preservada ao mexer no filtro de projeto', searchBox().value, searchWord);
  const projectsAfterFilter = [...view.contentEl.querySelectorAll('.aob-table tbody tr')].map(
    (row) => row.children[1].textContent,
  );
  check(
    'busca compõe com o filtro de projeto',
    projectsAfterFilter.every((project) => project === '—'),
    JSON.stringify(projectsAfterFilter),
  );
  setOperator('project', 'contains');
  document.body.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
  check('clicar fora fecha o popover', popoverFor('project') === null);

  const featureSearch = openFilter('feature').querySelector('.aob-popover-search');
  featureSearch.focus();
  featureSearch.value = 'lo';
  featureSearch.dispatchEvent(new window.Event('input'));
  await view.refresh();
  const featureSearchAfter = popoverFor('feature')?.querySelector('.aob-popover-search') ?? null;
  check('popover continua aberto depois de atualizar o board', featureSearchAfter !== null);
  check(
    'busca do popover mantém texto e foco depois de atualizar o board',
    featureSearchAfter !== null && featureSearchAfter.value === 'lo' && document.activeElement === featureSearchAfter,
  );
  pressEscape();
  check('Escape devolve o foco ao botão do filtro', document.activeElement === filterButton('feature'));

  const selectFor = (label) => {
    const field = [...view.contentEl.querySelectorAll('.aob-field')].find(
      (element) => element.querySelector('.aob-field-label')?.textContent === label,
    );
    return field ? field.querySelector('select') : null;
  };

  const sortSelect = selectFor('Ordenar por');
  check('filtro de ordenação existe', sortSelect !== null);
  sortSelect.value = 'title';
  sortSelect.dispatchEvent(new window.Event('change'));
  equal('busca preservada ao trocar a ordenação', searchBox().value, searchWord);
  const titlesSorted = [...view.contentEl.querySelectorAll('.aob-table tbody tr')].map(
    (row) => row.children[0].textContent,
  );
  const descending = [...titlesSorted].sort((left, right) => right.localeCompare(left));
  check(
    'ordenação por título aplicada com busca ativa',
    JSON.stringify(titlesSorted) === JSON.stringify(descending),
    `obtido ${JSON.stringify(titlesSorted)} vs esperado ${JSON.stringify(descending)}`,
  );
  selectFor('Ordenar por').value = 'mtime';
  selectFor('Ordenar por').dispatchEvent(new window.Event('change'));

  const sinceInput = view.contentEl.querySelector('.aob-since input[type="date"]');
  check('filtro de data existe', sinceInput !== null);
  sinceInput.value = '2020-01-01';
  sinceInput.dispatchEvent(new window.Event('change'));
  equal('busca preservada ao mexer no filtro de data', searchBox().value, searchWord);
  check('filtro de data mantém a busca aplicada', rowCount() <= rowsWithSearch, `${rowCount()} vs ${rowsWithSearch}`);
  view.contentEl.querySelector('.aob-since input[type="date"]').value = '';
  view.contentEl.querySelector('.aob-since input[type="date"]').dispatchEvent(new window.Event('change'));

  typeSearch(searchBox(), '');
  await flushSearch();
  equal('lista volta ao total depois de limpar a busca', rowCount(), kanbanBefore);

  equal('filtro de pendentes removido da barra', view.contentEl.querySelectorAll('.aob-check').length, 0);
  const headerLabels = [...view.contentEl.querySelectorAll('.aob-table thead th')].map(
    (cell) => cell.textContent,
  );
  check('coluna de pendentes removida da lista', !headerLabels.includes('Pendentes'), JSON.stringify(headerLabels));
  const sortOptions = [...(selectFor('Ordenar por')?.querySelectorAll('option') ?? [])].map(
    (option) => option.value,
  );
  check('ordenação por pendentes removida', !sortOptions.includes('pending'), JSON.stringify(sortOptions));

  const kanbanAgain = [...view.contentEl.querySelectorAll('.aob-tab')].find(
    (button) => button.textContent === 'Kanban',
  );
  kanbanAgain.click();
  check(
    'indicador de pendentes removido dos tiles',
    !/\d+\/\d+ pendentes/.test(view.contentEl.textContent),
  );
  const otherStates = stateFolders.filter((state) => state !== homeState);
  for (const state of otherStates) setStateShown(state, false);
  pressEscape();
  equal(
    'botão de estados mostra quantos estão marcados',
    filterButton('states').textContent,
    `Estados: 1 de ${stateFolders.length}`,
  );
  equal(
    'estados desmarcados somem do kanban',
    view.contentEl.querySelectorAll('.aob-column').length,
    1,
  );
  equal(
    'coluna com cards continua aberta',
    view.contentEl.querySelectorAll('.aob-column:not(.is-empty)').length,
    1,
  );

  const visibleBeforeDelete = view.contentEl.querySelectorAll('.aob-card').length;
  const firstCardUnder = (folderPath) => {
    const folder = vaultData.folders.get(folderPath);
    const direct = folder.children.find((child) => child.path.endsWith('.md'));
    if (direct) return { folder, file: direct };
    for (const child of folder.children) {
      if (!Array.isArray(child.children)) continue;
      const nested = firstCardUnder(child.path);
      if (nested) return nested;
    }
    return null;
  };
  const victimEntry = firstCardUnder(`board/${homeState}`);
  check(`harness encontra card em ${homeState}`, victimEntry !== null);
  const victim = victimEntry.file;
  vaultData.byPath.delete(victim.path);
  victimEntry.folder.children = victimEntry.folder.children.filter((child) => child.path !== victim.path);
  vault.emit('delete', { path: victim.path });
  await new Promise((resolve) => window.setTimeout(resolve, 800));
  equal(
    'arquivo apagado sai do kanban sem atualizar à mão',
    view.contentEl.querySelectorAll('.aob-card').length,
    visibleBeforeDelete - 1,
  );

  const createdPath = `board/${homeState}/card de teste do harness.md`;
  const divergentStatus = homeState === '4.done' ? 'Not Started' : 'Done';
  overrides.set(
    createdPath,
    [
      '---',
      `status: ${divergentStatus}`,
      'pr_url: https://github.com/org/repo/pull/1',
      '---',
      '',
      '### Descrição',
      'card criado pelo harness',
      '',
      '### Tarefas',
      '- [ ] uma tarefa',
      '',
    ].join('\n'),
  );
  const createdFile = new TFile(createdPath, { mtime: Date.now(), ctime: 0, size: 10, type: 'file' });
  vaultData.byPath.set(createdPath, createdFile);
  vaultData.folders.get(`board/${homeState}`).children.push(createdFile);
  vault.emit('create', createdFile);
  await new Promise((resolve) => window.setTimeout(resolve, 800));
  equal(
    'arquivo criado entra no kanban sem atualizar à mão',
    view.contentEl.querySelectorAll('.aob-card').length,
    visibleBeforeDelete,
  );

  const createdTile = tileTitled('card de teste do harness');
  check('card criado aparece no kanban', createdTile !== undefined);
  if (createdTile) {
    equal(
      'selo de divergência aparece só nos estados do fluxo',
      [...createdTile.querySelectorAll('.aob-badge.is-warning')].some((badge) => badge.textContent === `status ${divergentStatus}`),
      !['0.backlog', '5.archived'].includes(homeState),
    );
    check('tile do kanban é arrastável', createdTile.getAttribute('draggable') === 'true');
    const createdMenu = openTileMenu('card de teste do harness');
    const openPr = itemTitled(createdMenu, /^Abrir PR/);
    check('menu do card com PR oferece abrir o PR', openPr !== undefined);
    if (openPr) equal('abrir PR mostra repo#número', openPr.title, 'Abrir PR (repo#1)');
    const createdPrCopy = copyItems(createdMenu).find((item) => /PR/.test(item.title));
    check('card com PR mostra a ação de PR', createdPrCopy !== undefined);
    if (createdPrCopy) {
      createdPrCopy.callback();
      await tick();
      equal(
        'usa o nome do card como título do PR',
        clipboard[clipboard.length - 1],
        'card de teste do harness -> https://github.com/org/repo/pull/1',
      );
    }
    const createdNote = noteLeafFor(createdPath);
    plugin.refreshNoteBars();
    const prLink = createdNote.view.containerEl.querySelector('.aob-note-bar a.aob-open-pr');
    check('barra da nota com PR mostra o link do PR', prLink !== null);
    if (prLink) equal('link do PR aponta para o pr_url do card', prLink.getAttribute('href'), 'https://github.com/org/repo/pull/1');
    createdNote.detach();
  }

  const activateFor = (title) => {
    if (tileTitled(title) === undefined) return null;
    return itemTitled(openTileMenu(title), /^Ativar neste projeto$/) ?? null;
  };

  const kanbanTab = [...view.contentEl.querySelectorAll('.aob-tab')].find(
    (button) => button.textContent === 'Kanban',
  );
  if (kanbanTab && !kanbanTab.classList.contains('is-active')) kanbanTab.click();
  const clickStateAction = (label) => {
    [...openFilter('states').querySelectorAll('.aob-states-action')]
      .find((button) => button.textContent === label)
      .click();
  };

  clickStateAction('todos');
  equal('todos marca todos os estados', filterButton('states').textContent, 'Estados: todos');

  const baseTilesBeforeStates = view.contentEl.querySelectorAll('.aob-card').length;

  const stateActions = [...openFilter('states').querySelectorAll('.aob-states-action')].map(
    (button) => button.textContent,
  );
  check('ações de estado existem', stateActions.includes('todos') && stateActions.includes('nenhum'), JSON.stringify(stateActions));

  clickStateAction('nenhum');
  check(
    'nenhum esvazia o kanban com aviso',
    view.contentEl.querySelectorAll('.aob-card').length === 0 &&
      view.contentEl.textContent.includes('nenhum estado selecionado'),
    `${view.contentEl.querySelectorAll('.aob-card').length}`,
  );

  clickStateAction('todos');
  equal(
    'todos restaura os cards do kanban',
    view.contentEl.querySelectorAll('.aob-card').length,
    baseTilesBeforeStates,
  );

  pressEscape();

  const boxFor = (key, value) => valueBoxes(key).find((box) => box.getAttribute('data-value') === value);

  check('filtros de tipo e owner existem', filterButton('workType') !== null && filterButton('owner') !== null);
  if (filterButton('workType') !== null && filterButton('owner') !== null) {
    const workTypeOptions = valueBoxes('workType').map((box) => box.getAttribute('data-value'));
    check(
      'filtro de tipo lista os cinco work_types',
      ['implementation', 'report', 'investigation', 'experiment', 'epic'].every((value) => workTypeOptions.includes(value)),
      JSON.stringify(workTypeOptions),
    );
    const tilesWithAnyType = view.contentEl.querySelectorAll('.aob-card').length;
    const otherTypeTiles = view.contentEl.querySelectorAll('.aob-card .is-work-type').length;
    setChecked(boxFor('workType', 'implementation'), true);
    equal('botão de tipo resume o valor', filterButton('workType').textContent, 'Tipo: implementation');
    equal(
      'filtrar por implementation esconde os cards de outros tipos',
      JSON.stringify([view.contentEl.querySelectorAll('.aob-card').length, view.contentEl.querySelectorAll('.aob-card .is-work-type').length]),
      JSON.stringify([tilesWithAnyType - otherTypeTiles, 0]),
    );
    clearFilter('workType');
    equal('limpar o filtro de tipo restaura o kanban', view.contentEl.querySelectorAll('.aob-card').length, tilesWithAnyType);
    pressEscape();

    const ownerOptions = valueBoxes('owner').map((box) => box.getAttribute('data-value'));
    const someOwner = ownerOptions[0];
    if (someOwner !== undefined) {
      setChecked(boxFor('owner', someOwner), true);
      const filteredByOwner = view.contentEl.querySelectorAll('.aob-card').length;
      clearFilter('owner');
      setOperator('owner', 'isEmpty');
      equal('owner sem valor vira Está vazio', filterButton('owner').textContent, 'Owner: está vazio');
      const withoutOwner = view.contentEl.querySelectorAll('.aob-card').length;
      clearFilter('owner');
      check(
        'filtrar por owner reduz o kanban',
        filteredByOwner > 0 && filteredByOwner < tilesWithAnyType && withoutOwner < tilesWithAnyType,
        JSON.stringify([someOwner, filteredByOwner, withoutOwner, tilesWithAnyType]),
      );
    }
    pressEscape();
  }

  const optionsOf = (key) => valueBoxes(key).map((box) => box.getAttribute('data-value'));
  const everyFeature = optionsOf('feature');
  const everyProject = optionsOf('project');
  const narrowingProject = everyProject.find((project) => {
    setChecked(boxFor('project', project), true);
    const narrowed = optionsOf('feature');
    clearFilter('project');
    return narrowed.length > 0 && narrowed.length < everyFeature.length;
  });
  check('algum projeto restringe a lista de features', narrowingProject !== undefined);
  if (narrowingProject !== undefined) {
    setChecked(boxFor('project', narrowingProject), true);
    const [projectFeature] = optionsOf('feature');
    equal('projeto marcado não restringe a própria lista', JSON.stringify(optionsOf('project')), JSON.stringify(everyProject));
    clearFilter('project');
    setChecked(boxFor('feature', projectFeature), true);
    check('feature marcada mantém o projeto dela na lista', optionsOf('project').includes(narrowingProject));
    clearFilter('feature');
    equal('limpar os filtros devolve todas as features', JSON.stringify(optionsOf('feature')), JSON.stringify(everyFeature));
  }
  pressEscape();

  check('filtro de origem existe', filterButton('origin') !== null);
  if (filterButton('origin') !== null) {
    const originOptions = valueBoxes('origin').map((box) => box.getAttribute('data-value'));
    check('filtro de origem lista user e ai', ['user', 'ai'].every((value) => originOptions.includes(value)), JSON.stringify(originOptions));
    const labelsText = openFilter('origin').textContent;
    check('filtro de origem usa os rótulos Pessoa e IA', labelsText.includes('Pessoa') && labelsText.includes('IA'), labelsText);
    const tilesBeforeOrigin = view.contentEl.querySelectorAll('.aob-card').length;
    setChecked(boxFor('origin', 'ai'), true);
    equal('botão de origem resume o valor', filterButton('origin').textContent, 'Origem: IA');
    const aiTiles = view.contentEl.querySelectorAll('.aob-card').length;
    check('filtrar por origem IA reduz o kanban', aiTiles < tilesBeforeOrigin, JSON.stringify([aiTiles, tilesBeforeOrigin]));
    check(
      'só cards da IA aparecem com o filtro de origem IA',
      view.contentEl.querySelectorAll('.aob-card .aob-badge.is-origin-ai').length === aiTiles,
    );
    clearFilter('origin');
    equal('limpar o filtro de origem restaura o kanban', view.contentEl.querySelectorAll('.aob-card').length, tilesBeforeOrigin);
    pressEscape();
  }

  const repoBadges = [...view.contentEl.querySelectorAll('.aob-card .aob-badge[title]:not(.is-origin):not(.is-error):not(.is-warning):not(.is-active):not(.is-work-type)')];
  check(
    'badge de projeto do card mostra só o nome do repo, com o slug no title',
    repoBadges.length > 0 &&
      repoBadges.every((badge) => !badge.textContent.includes('/') && badge.getAttribute('title').endsWith(`/${badge.textContent}`)),
    JSON.stringify(repoBadges.slice(0, 3).map((badge) => [badge.textContent, badge.getAttribute('title')])),
  );

  const checkActivation = (name, card, missingReason) => {
    if (card === undefined) {
      skip(name, missingReason);
      return;
    }
    const button = activateFor(card.title);
    check(name, button !== null && !button.disabled, `${card.title}: ${button === null ? 'sem item' : 'desabilitado'}`);
  };
  const projectCards = cardsWithIndexedProject();
  checkActivation(
    'ativar habilitado quando o projeto tem state e a pasta não casa com o repo',
    projectCards.find((card) => card.acceptsActivation && !card.folderMatchesRepo),
    'nenhum card de projeto com state e pasta de nome diferente do repo',
  );
  checkActivation(
    'ativar habilitado por fallback quando a pasta ainda não tem state',
    projectCards.find((card) => !card.hasStateFile),
    'nenhum card de projeto sem .agent_obsidian',
  );

  const perfFolder = vaultData.folders.get(`board/${homeState}`);
  const baseTiles = view.contentEl.querySelectorAll('.aob-card').length;
  const syntheticFiles = [];
  for (let index = 0; index < 500; index += 1) {
    const relativePath = `board/${homeState}/card sintetico ${index}.md`;
    const file = new TFile(relativePath, { mtime: Date.now(), ctime: 0, size: 10, type: 'file' });
    vaultData.byPath.set(relativePath, file);
    perfFolder.children.push(file);
    syntheticFiles.push(file);
  }
  await view.refresh();
  equal(
    'board sintético entra no kanban',
    view.contentEl.querySelectorAll('.aob-card').length,
    baseTiles + syntheticFiles.length,
  );

  const perfInput = view.contentEl.querySelector('.aob-filters input.aob-search');
  const startedAt = Date.now();
  perfInput.focus();
  perfInput.value = 'card sintetico 42';
  perfInput.dispatchEvent(new window.Event('input'));
  await new Promise((resolve) => window.setTimeout(resolve, 300));
  const elapsedMs = Date.now() - startedAt;
  check('busca responde em board maior', elapsedMs < 2000, `${elapsedMs}ms`);
  const syntheticMatches = view.contentEl.querySelectorAll('.aob-card').length;
  check('busca filtra no board sintético', syntheticMatches >= 1 && syntheticMatches <= 20, `${syntheticMatches}`);
  check('busca mantém o foco no board sintético', document.activeElement === perfInput);

  for (const file of syntheticFiles) {
    vaultData.byPath.delete(file.path);
    perfFolder.children = perfFolder.children.filter((child) => child !== file);
  }
  perfInput.value = '';
  perfInput.dispatchEvent(new window.Event('input'));
  await new Promise((resolve) => window.setTimeout(resolve, 300));
  await view.refresh();
  equal('board sintético removido', view.contentEl.querySelectorAll('.aob-card').length, baseTiles);

  for (const reason of skipped) console.log(`  - não verificado: ${reason}`);
  const total = passed + failures.length;
  if (failures.length > 0) {
    console.error(`\n${failures.length} de ${total} verificações falharam:\n`);
    for (const failure of failures) console.error(`  ✗ ${failure}`);
    process.exit(1);
  }
  console.log(`\n${passed}/${total} verificações passaram.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
