const fs = require('fs');
const path = require('path');
const Module = require('module');
const yaml = require('js-yaml');
const { JSDOM } = require('jsdom');
const { CARDS, HOME_STATE, STATES, cardPath, createFixtureVault } = require('./fixtureVault.cjs');

const PLUGIN_DIR = path.resolve(__dirname, '..');
const TIMER_SPEEDUP = 20;
const fixture = createFixtureVault();
const VAULT = fixture.vaultPath;
process.on('exit', fixture.remove);

let passed = 0;
const failures = [];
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
const realSetTimeout = window.setTimeout.bind(window);
window.setTimeout = (callback, delay = 0) => realSetTimeout(callback, delay / TIMER_SPEEDUP);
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
const savedSettings = [];
const openModals = [];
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
  async saveData(data) {
    savedSettings.push(JSON.parse(JSON.stringify(data)));
  }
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
  open() {
    openModals.push(this);
    this.onOpen();
  }
  close() {
    openModals.splice(openModals.indexOf(this), 1);
    this.onClose();
  }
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

  for (const root of ['board', 'condensed memory', 'resources', 'templates']) {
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
  on: (event, handler) => {
    const handlers = vaultHandlers.get(event) ?? [];
    handlers.push(handler);
    vaultHandlers.set(event, handlers);
    return { event };
  },
  offref: () => {},
  createFolder: async (relativePath) => {
    fs.mkdirSync(path.join(VAULT, ...relativePath.split('/')), { recursive: true });
    vaultData.folders.set(relativePath, new TFolder(relativePath));
  },
  create: async (relativePath, content) => {
    fs.writeFileSync(path.join(VAULT, ...relativePath.split('/')), content, { flag: 'wx' });
    const file = new TFile(relativePath, { mtime: Date.now(), ctime: 0, size: content.length, type: 'file' });
    linkFile(file);
    return file;
  },
  emit: (event, payload) => {
    for (const handler of vaultHandlers.get(event) ?? []) handler(payload);
  },
};

function parentFolder(relativePath) {
  return vaultData.folders.get(relativePath.slice(0, relativePath.lastIndexOf('/')));
}

function linkFile(file) {
  vaultData.byPath.set(file.path, file);
  parentFolder(file.path).children.push(file);
}

const fileManager = {
  renameFile: async (file, targetPath) => {
    fs.renameSync(path.join(VAULT, ...file.path.split('/')), path.join(VAULT, ...targetPath.split('/')));
    const source = parentFolder(file.path);
    source.children = source.children.filter((child) => child !== file);
    vaultData.byPath.delete(file.path);
    file.path = targetPath;
    linkFile(file);
  },
  processFrontMatter: async (file, change) => {
    const absolute = path.join(VAULT, ...file.path.split('/'));
    const [, block, body] = /^---\n([\s\S]*?)\n---([\s\S]*)$/.exec(fs.readFileSync(absolute, 'utf8'));
    const frontmatter = yaml.load(block) ?? {};
    change(frontmatter);
    fs.writeFileSync(absolute, `---\n${yaml.dump(frontmatter).trimEnd()}\n---${body}`);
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

const app = {
  vault,
  fileManager,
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

  equal('colunas = pastas de estado', view.contentEl.querySelectorAll('.aob-column').length, STATES.length);
  equal('tiles = cards do board', view.contentEl.querySelectorAll('.aob-card').length, Object.keys(CARDS).length);
  equal('três abas', view.contentEl.querySelectorAll('.aob-tab').length, 3);

  const kanbanBefore = view.contentEl.querySelectorAll('.aob-card').length;

  const projectsTab = [...view.contentEl.querySelectorAll('.aob-tab')].find(
    (button) => button.textContent === 'Projetos',
  );
  projectsTab.click();
  const projectRows = view.contentEl.querySelectorAll('.aob-table tbody tr').length;
  check('painel de projetos lista os projetos encontrados', projectRows === 2, `linhas: ${projectRows}`);
  check(
    'painel de projetos mostra o projeto do vault',
    view.contentEl.textContent.includes(path.basename(VAULT)),
  );
  check('painel de projetos mostra o card ativo', view.contentEl.textContent.includes(CARDS.active.title));

  const boardTab = [...view.contentEl.querySelectorAll('.aob-tab')].find(
    (button) => button.textContent === 'Kanban',
  );
  boardTab.click();
  equal('kanban restaurado', view.contentEl.querySelectorAll('.aob-card').length, kanbanBefore);

  const stateLabelOf = (state) =>
    view.contentEl.querySelector(`.aob-column-name[data-state="${state}"]`)?.textContent ?? '';
  const homeLabel = stateLabelOf(HOME_STATE);
  equal('coluna mostra o rótulo do estado', homeLabel, 'Em andamento');

  const waitForCards = async (count) => {
    const deadline = Date.now() + 2000;
    while (view.contentEl.querySelectorAll('.aob-card').length !== count && Date.now() < deadline) {
      await new Promise((resolve) => realSetTimeout(resolve, 5));
    }
  };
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

  const boardArea = () => view.contentEl.querySelector('.aob-main');
  const selectedTitles = () =>
    [...view.contentEl.querySelectorAll('.aob-card.is-selected .aob-card-title')].map((title) => title.textContent).join();
  const revealed = [];
  window.Element.prototype.scrollIntoView = function (options) {
    revealed.push({ title: this.querySelector('.aob-card-title')?.textContent, block: options?.block, noteOpen: opened.length });
  };

  const firstTitle = CARDS.home.title;
  const areaBeforeClick = boardArea();
  areaBeforeClick.scrollTop = 120;
  areaBeforeClick.scrollLeft = 30;
  const openedBeforeClick = opened.length;
  tileTitled(firstTitle).click();
  await tick();
  check('clicar no card não redesenha o board', boardArea() === areaBeforeClick);
  equal('clicar no card mantém a rolagem', `${boardArea().scrollTop},${boardArea().scrollLeft}`, '120,30');
  equal(
    'card clicado continua visível depois que a nota abre',
    JSON.stringify(revealed),
    JSON.stringify([{ title: firstTitle, block: 'nearest', noteOpen: openedBeforeClick + 1 }]),
  );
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
  equal('destaque passa para o segundo card', selectedTitles(), otherTile.querySelector('.aob-card-title').textContent);
  check('segundo card abre na aba já dividida', besideLeaf?.openedPath?.endsWith(`/${otherTile.querySelector('.aob-card-title').textContent}.md`) === true, besideLeaf?.openedPath);
  besideLeaf?.detach();
  tileTitled(firstTitle).click();
  await tick();
  equal('aba fechada pelo usuário é recriada no próximo clique', splits, 2);

  const areaBeforeRefresh = boardArea();
  areaBeforeRefresh.scrollTop = 80;
  areaBeforeRefresh.scrollLeft = 20;
  const refreshing = view.refresh();
  check('board continua na tela enquanto atualiza', boardArea() === areaBeforeRefresh);
  await refreshing;
  check('atualizar redesenha o board', boardArea() !== areaBeforeRefresh);
  equal('atualizar mantém a rolagem', `${boardArea().scrollTop},${boardArea().scrollLeft}`, '80,20');
  equal('atualizar mantém o destaque', selectedTitles(), firstTitle);
  const openTabNamed = (label) =>
    [...view.contentEl.querySelectorAll('.aob-tab')].find((button) => button.textContent === label).click();
  openTabNamed('Lista');
  equal('trocar de aba começa do início', boardArea().scrollTop, 0);
  const listArea = boardArea();
  listArea.scrollTop = 60;
  const listRow = listArea.querySelector('.aob-table tbody tr:not(.is-selected)');
  listRow.click();
  await tick();
  check('clicar na lista não redesenha a tela', boardArea() === listArea && listArea.scrollTop === 60);
  check('clicar na lista destaca só a linha clicada', listRow.classList.contains('is-selected') && listArea.querySelectorAll('tr.is-selected').length === 1);
  openTabNamed('Kanban');

  const columnButtons = () =>
    [...view.contentEl.querySelectorAll('.aob-column-scroll')]
      .filter((button) => !button.hidden)
      .map((button) => button.getAttribute('aria-label'))
      .join();
  const columnWidth = 170;
  const scrollableArea = boardArea();
  scrollableArea.scrollLeft = 0;
  Object.defineProperty(scrollableArea, 'scrollWidth', { value: 1010 });
  Object.defineProperty(scrollableArea, 'clientWidth', { value: 700, configurable: true });
  scrollableArea.scrollTo = ({ left }) => {
    scrollableArea.scrollLeft = left;
    scrollableArea.dispatchEvent(new window.Event('scroll'));
  };
  [...scrollableArea.querySelectorAll('.aob-column')].forEach((column, index) => {
    column.getBoundingClientRect = () => ({ left: index * columnWidth - scrollableArea.scrollLeft });
  });
  const goToColumn = (label) => view.contentEl.querySelector(`.aob-column-scroll[aria-label="${label}"]`).click();
  view.onResize();
  equal('no início só aparece o botão da próxima coluna', columnButtons(), 'Próxima coluna');
  goToColumn('Próxima coluna');
  equal('botão leva à próxima coluna', scrollableArea.scrollLeft, columnWidth);
  equal('no meio aparecem os dois botões', columnButtons(), 'Coluna anterior,Próxima coluna');
  goToColumn('Próxima coluna');
  equal('no fim só aparece o botão da coluna anterior', columnButtons(), 'Coluna anterior');
  goToColumn('Coluna anterior');
  equal('botão volta à coluna anterior', scrollableArea.scrollLeft, columnWidth);
  scrollableArea.scrollLeft = 0;
  Object.defineProperty(scrollableArea, 'clientWidth', { value: 1010 });
  view.onResize();
  equal('board que cabe na tela não mostra botões', columnButtons(), '');
  openTabNamed('Lista');
  equal('lista não tem botões de coluna', view.contentEl.querySelectorAll('.aob-column-scroll').length, 0);
  openTabNamed('Kanban');

  const menusBefore = menus.length;
  const contextEvent = new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  tileTitled(firstTitle).dispatchEvent(contextEvent);
  check('botão direito no card abre o menu', menus.length === menusBefore + 1 && contextEvent.defaultPrevented);

  const cardMenu = openTileMenu(firstTitle);
  equal('menu do card começa com Abrir ao lado', cardMenu.items[0]?.title, 'Abrir ao lado');
  const moveLabel = cardMenu.items.find((item) => item.title === 'Mover para…');
  check('menu tem o título Mover para…', moveLabel !== undefined && moveLabel.isLabel);
  check('menu não oferece mover para o estado atual', !cardMenu.items.some((item) => item.title === homeLabel));
  const otherLabels = STATES.filter((state) => state !== HOME_STATE).map(stateLabelOf);
  check('menu oferece mover para os outros estados', otherLabels.every((label) => cardMenu.items.some((item) => item.title === label)), JSON.stringify(otherLabels));
  const copies = copyItems(cardMenu);
  equal('card sem PR só tem a ação de copiar do estado', copies.length, 1);
  check('card sem PR não oferece copiar o PR', itemTitled(cardMenu, /^Copiar nome e link do PR$/) === undefined);
  copies[0]?.callback();
  await tick();
  equal('clipboard recebeu um texto', clipboard.length, 1);
  equal(
    'texto copiado é o comando do estado com o caminho absoluto do card',
    clipboard[0],
    `/work-on-card "${path.join(VAULT, cardPath(CARDS.home)).replace(/\\/g, '/')}"`,
  );
  check('copiar avisa que copiou', notices.some((notice) => String(notice).startsWith('Copiado')));

  const activeTitles = [...view.contentEl.querySelectorAll('.aob-card.is-active .aob-card-title')].map((title) => title.textContent);
  equal('só o current_card do projeto está destacado', activeTitles.join(), CARDS.active.title);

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
  const cardNote = noteLeafFor(cardPath(CARDS.home));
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
  check('barra de card sem PR não tem o botão de copiar o PR', bar !== null && bar.querySelector('.aob-copy-pr') === null);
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

  const searchWord = 'painel';
  const editedWord = `${searchWord.slice(0, 1)}§${searchWord.slice(1)}`;
  typeSearch(searchInput, searchWord);
  await flushSearch();
  equal('busca encontra os cards com a palavra no título', rowCount(), 3);

  searchInput.value = editedWord;
  searchInput.setSelectionRange(2, 2);
  searchInput.dispatchEvent(new window.Event('input'));
  await flushSearch();
  equal('edição no meio do texto mantém o valor digitado', searchInput.value, editedWord);
  equal('edição no meio do texto mantém o cursor', searchInput.selectionStart, 2);
  check('edição no meio do texto mantém o foco', document.activeElement === searchInput);
  equal('texto editado é aplicado ao filtro', rowCount(), 0);

  typeSearch(searchInput, 'conciliação');
  await flushSearch();
  equal('busca também encontra pela descrição', view.contentEl.querySelector('.aob-table tbody td')?.firstChild.textContent, CARDS.active.title);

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

  setStateShown(HOME_STATE, false);
  equal('busca preservada ao mexer no filtro de estado', searchBox().value, searchWord);
  check('popover de estados continua aberto depois do clique', popoverFor('states') !== null);
  const statesAfterChip = [...view.contentEl.querySelectorAll('.aob-table tbody tr')].map(
    (row) => row.children[2].dataset.state,
  );
  equal('busca compõe com o filtro de estado', statesAfterChip.join(), CARDS.statelessProject.state);
  setStateShown(HOME_STATE, true);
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
  setChecked(valueBoxes('project')[1], true);
  equal('botão de projeto conta os selecionados', filterButton('project').textContent, 'Projeto: 2 selecionados');
  clearFilter('project');
  equal('Limpar zera o filtro de projeto', filterButton('project').textContent, 'Projeto');

  setOperator('project', 'isEmpty');
  check('Está vazio esconde a lista de valores', popoverFor('project').querySelector('.aob-popover-list').classList.contains('aob-hidden'));
  equal('botão de projeto mostra está vazio', filterButton('project').textContent, 'Projeto: está vazio');
  const projectsAfterFilter = [...view.contentEl.querySelectorAll('.aob-table tbody tr')].map(
    (row) => row.children[1].textContent,
  );
  equal('busca compõe com o filtro de projeto', projectsAfterFilter.join(), '—');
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
  check(
    'botão de inverter a ordem fica junto de Ordenar por',
    sortSelect.closest('.aob-field').querySelector('.aob-sort-direction') !== null,
  );
  check('filtro de ordenação existe', sortSelect !== null);
  sortSelect.value = 'title';
  sortSelect.dispatchEvent(new window.Event('change'));
  equal('busca preservada ao trocar a ordenação', searchBox().value, searchWord);
  const titlesSorted = [...view.contentEl.querySelectorAll('.aob-table tbody tr')].map(
    (row) => row.children[0].firstChild.textContent,
  );
  equal(
    'ordenação por título aplicada com busca ativa',
    titlesSorted.join(),
    [CARDS.statelessProject, CARDS.renamedProject, CARDS.home].map((card) => card.title).join(),
  );
  selectFor('Ordenar por').value = 'mtime';
  selectFor('Ordenar por').dispatchEvent(new window.Event('change'));

  const sinceInput = view.contentEl.querySelector('.aob-since input[type="date"]');
  check('filtro de data existe', sinceInput !== null);
  sinceInput.value = '2020-01-01';
  sinceInput.dispatchEvent(new window.Event('change'));
  equal('filtro de data tira o card antigo e mantém a busca aplicada', rowCount(), 2);
  view.contentEl.querySelector('.aob-since input[type="date"]').value = '';
  view.contentEl.querySelector('.aob-since input[type="date"]').dispatchEvent(new window.Event('change'));

  typeSearch(searchBox(), '');
  await flushSearch();
  equal('lista volta ao total depois de limpar a busca', rowCount(), kanbanBefore);

  const kanbanAgain = [...view.contentEl.querySelectorAll('.aob-tab')].find(
    (button) => button.textContent === 'Kanban',
  );
  kanbanAgain.click();
  const otherStates = STATES.filter((state) => state !== HOME_STATE);
  for (const state of otherStates) setStateShown(state, false);
  pressEscape();
  equal(
    'botão de estados mostra quantos estão marcados',
    filterButton('states').textContent,
    `Estados: 1 de ${STATES.length}`,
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
  const homeFolder = vaultData.folders.get(`board/${HOME_STATE}`);
  const victim = { path: cardPath(CARDS.home) };
  vaultData.byPath.delete(victim.path);
  homeFolder.children = homeFolder.children.filter((child) => child.path !== victim.path);
  vault.emit('delete', { path: victim.path });
  await waitForCards(visibleBeforeDelete - 1);
  equal(
    'arquivo apagado sai do kanban sem atualizar à mão',
    view.contentEl.querySelectorAll('.aob-card').length,
    visibleBeforeDelete - 1,
  );

  const createdPath = `board/${HOME_STATE}/card de teste do harness.md`;
  overrides.set(
    createdPath,
    [
      '---',
      'status: Done',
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
  homeFolder.children.push(createdFile);
  vault.emit('create', createdFile);
  await waitForCards(visibleBeforeDelete);
  equal(
    'arquivo criado entra no kanban sem atualizar à mão',
    view.contentEl.querySelectorAll('.aob-card').length,
    visibleBeforeDelete,
  );

  const createdTile = tileTitled('card de teste do harness');
  check('card criado aparece no kanban', createdTile !== undefined);
  if (createdTile) {
    check(
      'status diferente da pasta mostra o selo de divergência',
      [...createdTile.querySelectorAll('.aob-badge.is-warning')].some((badge) => badge.textContent === 'status Done'),
    );
    check('tile do kanban é arrastável', createdTile.getAttribute('draggable') === 'true');
    const originalActions = plugin.settings.actionsJson;
    plugin.settings.actionsJson = JSON.stringify([
      ...JSON.parse(originalActions),
      { id: 'copy-pr', label: 'nome e link do PR', states: STATES, onlyWithPr: true, text: '{{pr}} -> {{pr_url}}' },
    ]);
    const createdMenu = openTileMenu('card de teste do harness');
    check('ação de PR salva nas settings não repete o item', !copyItems(createdMenu).some((item) => /PR/.test(item.title)));
    const openPr = itemTitled(createdMenu, /^Abrir PR/);
    check('menu do card com PR oferece abrir o PR', openPr !== undefined);
    if (openPr) equal('abrir PR mostra repo#número', openPr.title, 'Abrir PR (repo#1)');
    const createdPrCopy = itemTitled(createdMenu, /^Copiar nome e link do PR$/);
    check('card com PR mostra a ação de PR', createdPrCopy !== undefined);
    if (createdPrCopy) {
      createdPrCopy.callback();
      await tick();
      equal('copiar o PR não manda colar no agente', notices[notices.length - 1], 'Copiado');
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
    const prCopyButton = createdNote.view.containerEl.querySelector('.aob-note-bar .aob-copy-pr');
    equal('barra da nota com PR tem o botão de copiar', prCopyButton?.textContent, 'Copiar nome e link do PR');
    clipboard.length = 0;
    prCopyButton?.click();
    await tick();
    equal('botão da barra copia o nome e o link do PR', clipboard.join(), 'card de teste do harness -> https://github.com/org/repo/pull/1');
    plugin.settings.actionsJson = originalActions;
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

  setChecked(boxFor('owner', 'ana'), true);
  equal('filtrar por owner mostra só os cards dele', view.contentEl.querySelectorAll('.aob-card').length, 1);
  clearFilter('owner');
  setOperator('owner', 'isEmpty');
  equal('owner sem valor vira Está vazio', filterButton('owner').textContent, 'Owner: está vazio');
  clearFilter('owner');
  pressEscape();

  const optionsOf = (key) => valueBoxes(key).map((box) => box.getAttribute('data-value'));
  const everyFeature = optionsOf('feature');
  const everyProject = optionsOf('project');
  const narrowingProject = 'github.com/user/my-app';
  setChecked(boxFor('project', narrowingProject), true);
  equal('projeto marcado restringe a lista de features', optionsOf('feature').join(), CARDS.renamedProject.fields.feature);
  equal('projeto marcado não restringe a própria lista', optionsOf('project').join(), everyProject.join());
  clearFilter('project');
  setChecked(boxFor('feature', CARDS.renamedProject.fields.feature), true);
  equal('feature marcada restringe a lista de projetos', optionsOf('project').join(), 'github.com/user/my-app,github.com/user/my-vault');
  clearFilter('feature');
  equal('limpar os filtros devolve todas as features', optionsOf('feature').join(), everyFeature.join());
  pressEscape();

  const originOptions = valueBoxes('origin').map((box) => box.getAttribute('data-value'));
  check('filtro de origem lista user e ai', ['user', 'ai'].every((value) => originOptions.includes(value)), JSON.stringify(originOptions));
  const labelsText = openFilter('origin').textContent;
  check('filtro de origem usa os rótulos Pessoa e IA', labelsText.includes('Pessoa') && labelsText.includes('IA'), labelsText);
  const tilesBeforeOrigin = view.contentEl.querySelectorAll('.aob-card').length;
  setChecked(boxFor('origin', 'ai'), true);
  equal('botão de origem resume o valor', filterButton('origin').textContent, 'Origem: IA');
  equal('mudar um filtro salva as settings', savedSettings.at(-1)?.filters.origin.values.join(), 'ai');
  const aiTiles = view.contentEl.querySelectorAll('.aob-card').length;
  check('filtrar por origem IA reduz o kanban', aiTiles < tilesBeforeOrigin, JSON.stringify([aiTiles, tilesBeforeOrigin]));
  check(
    'só cards da IA aparecem com o filtro de origem IA',
    view.contentEl.querySelectorAll('.aob-card .aob-badge.is-origin-ai').length === aiTiles,
  );
  clearFilter('origin');
  pressEscape();

  const repoBadges = [...view.contentEl.querySelectorAll('.aob-card .aob-badge[title]:not(.is-origin):not(.is-error):not(.is-warning):not(.is-active):not(.is-work-type)')];
  check(
    'badge de projeto do card mostra só o nome do repo, com o slug no title',
    repoBadges.length > 0 &&
      repoBadges.every((badge) => !badge.textContent.includes('/') && badge.getAttribute('title').endsWith(`/${badge.textContent}`)),
    JSON.stringify(repoBadges.slice(0, 3).map((badge) => [badge.textContent, badge.getAttribute('title')])),
  );

  const checkActivation = (name, card) => {
    const button = activateFor(card.title);
    check(name, button !== null && !button.disabled, button === null ? 'sem item' : 'desabilitado');
  };
  checkActivation('ativar habilitado quando o projeto tem state e a pasta não casa com o repo', CARDS.renamedProject);
  checkActivation('ativar habilitado por fallback quando a pasta ainda não tem state', CARDS.statelessProject);

  await checkWritingActions(view);

  const total = passed + failures.length;
  if (failures.length > 0) {
    console.error(`\n${failures.length} de ${total} verificações falharam:\n`);
    for (const failure of failures) console.error(`  ✗ ${failure}`);
    process.exit(1);
  }
  console.log(`\n${passed}/${total} verificações passaram.`);
}

async function checkWritingActions(view) {
  const vaultState = path.join(VAULT, '.agent_obsidian');
  const renamedState = path.join(fixture.renamedProjectPath, '.agent_obsidian');
  const statelessState = path.join(fixture.statelessProjectPath, '.agent_obsidian');
  const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  const currentCard = (file) => readJson(file).current_card;
  const absolute = (relativePath) => path.join(VAULT, ...relativePath.split('/'));
  const onDisk = (relativePath) => fs.existsSync(absolute(relativePath));
  const inState = (card, state) => `board/${state}/${card.title}.md`;
  const pause = () => new Promise((resolve) => realSetTimeout(resolve, 40));
  const noticed = (text) => notices.some((notice) => String(notice).includes(text));

  const openTab = (label) => [...view.contentEl.querySelectorAll('.aob-tab')].find((tab) => tab.textContent === label).click();
  const chooseInMenu = async (card, label) => {
    notices.length = 0;
    const tile = [...view.contentEl.querySelectorAll('.aob-card')].find(
      (candidate) => candidate.querySelector('.aob-card-title').textContent === card.title,
    );
    tile.querySelector('.aob-card-menu').click();
    menus.at(-1).items.find((item) => item.title === label).callback();
    await pause();
  };
  const answer = async (label) => {
    const buttons = [...(openModals.at(-1)?.contentEl.querySelectorAll('button') ?? [])];
    const button = buttons.find((candidate) => candidate.textContent === label);
    check(`o diálogo aberto oferece "${label}"`, button !== undefined, buttons.map((candidate) => candidate.textContent).join());
    button?.click();
    await pause();
  };
  const projectRow = (projectName) =>
    [...view.contentEl.querySelectorAll('.aob-table tbody tr')].find(
      (candidate) => candidate.querySelector('.aob-card-title').textContent === projectName,
    );
  const clickInProject = async (projectName, label) => {
    notices.length = 0;
    [...projectRow(projectName).querySelectorAll('button')].find((button) => button.textContent === label).click();
    await pause();
  };

  await checkMoves();
  await checkActivations();
  await checkProjectActions();
  await checkCardCreation();

  async function checkMoves() {
    const waiting = CARDS.statelessProject;
    await chooseInMenu(waiting, 'Em andamento');
    await answer('Cancelar');
    check('cancelar o aviso não move o card', onDisk(cardPath(waiting)));
    await chooseInMenu(waiting, 'Em andamento');
    openModals.at(-1).close();
    await pause();
    check('fechar o aviso não move o card', onDisk(cardPath(waiting)));
    await chooseInMenu(waiting, 'Em andamento');
    await answer('Copiar o comando');
    equal('copiar o comando no lugar de mover', clipboard.at(-1), `/start-card "${absolute(cardPath(waiting)).replace(/\\/g, '/')}"`);
    check('copiar o comando não move o card', onDisk(cardPath(waiting)));

    const active = CARDS.active;
    const reviewed = inState(active, '3.in_review');
    await chooseInMenu(active, 'Em revisão');
    await answer('Mover mesmo assim');
    check('confirmar move o arquivo', onDisk(reviewed) && !onDisk(cardPath(active)));
    const frontmatter = parseFrontmatter(reviewed);
    equal('mover atualiza o status', JSON.stringify(frontmatter.status), '["In Review"]');
    check('mover grava a data de revisão', frontmatter.reviewed !== undefined);
    equal('mover atualiza o caminho do card ativo', currentCard(vaultState).path, absolute(reviewed));

    const { renameFile, processFrontMatter } = fileManager;
    fileManager.renameFile = async () => {
      throw new Error('arquivo em uso');
    };
    await chooseInMenu(active, 'Backlog');
    fileManager.renameFile = renameFile;
    check('falha ao mover é avisada', noticed('Não foi possível mover'), notices.join());
    equal('falha ao mover não muda o status', JSON.stringify(parseFrontmatter(reviewed).status), '["In Review"]');
    equal('falha ao mover mantém o caminho do card ativo', currentCard(vaultState).path, absolute(reviewed));

    fileManager.processFrontMatter = async () => {
      throw new Error('arquivo em uso');
    };
    await chooseInMenu(active, 'Backlog');
    fileManager.processFrontMatter = processFrontMatter;
    check('falha ao gravar o status é avisada', noticed('o status do card não foi atualizado'), notices.join());
    equal('falha no status ainda atualiza o caminho do card ativo', currentCard(vaultState).path, absolute(inState(active, '0.backlog')));

    const stateBefore = fs.readFileSync(vaultState, 'utf8');
    fs.writeFileSync(vaultState, '{ quebrado');
    await chooseInMenu(active, 'Não iniciado');
    check('falha ao atualizar o projeto é avisada', noticed('ficou com o caminho antigo'), notices.join());
    fs.writeFileSync(vaultState, stateBefore.replace('0.backlog', '1.not_started'));
    await view.refresh();

    const done = CARDS.done;
    const archived = inState(done, '5.archived');
    linkFile(new TFile(archived, { mtime: 0, ctime: 0, size: 1, type: 'file' }));
    await chooseInMenu(done, 'Arquivado');
    check('nome repetido no destino é avisado', noticed('já existe um card'), notices.join());
    check('nome repetido no destino não move', onDisk(cardPath(done)));
    vaultData.byPath.delete(archived);
    parentFolder(archived).children = parentFolder(archived).children.filter((child) => child.path !== archived);
  }

  async function checkActivations() {
    const { renamedProject, statelessProject, done, active } = CARDS;
    await chooseInMenu(renamedProject, 'Ativar neste projeto');
    equal('ativar em projeto livre grava o card sem perguntar', currentCard(renamedState)?.name, renamedProject.title);

    await chooseInMenu(done, 'Ativar neste projeto');
    await answer('Cancelar');
    equal('cancelar a troca mantém o card ativo', currentCard(vaultState).name, active.title);
    await chooseInMenu(done, 'Ativar neste projeto');
    await answer('Trocar card');
    equal('confirmar a troca grava o card novo', currentCard(vaultState).path, absolute(cardPath(done)));

    await chooseInMenu(statelessProject, 'Ativar neste projeto');
    await answer('Cancelar');
    check('cancelar o preparo não cria a configuração', !fs.existsSync(statelessState));
    await chooseInMenu(statelessProject, 'Ativar neste projeto');
    await answer('Preparar e ativar');
    equal('confirmar o preparo cria a configuração com o card', currentCard(statelessState).name, statelessProject.title);
  }

  async function checkProjectActions() {
    openTab('Projetos');
    await clickInProject('my_vault', 'Corrigir configuração');
    await answer('Cancelar');
    check('cancelar a correção não muda a configuração', readJson(vaultState).guidelines_path === undefined);
    await clickInProject('my_vault', 'Corrigir configuração');
    await answer('Corrigir configuração');
    equal('confirmar a correção grava o caminho das diretrizes', readJson(vaultState).guidelines_path, path.join(VAULT, 'guidelines'));
    equal('corrigir mantém o card ativo', currentCard(vaultState).name, CARDS.done.title);

    await clickInProject('my_vault', 'Tirar card ativo');
    await answer('Cancelar');
    equal('cancelar mantém o card ativo', currentCard(vaultState).name, CARDS.done.title);
    await clickInProject('my_vault', 'Tirar card ativo');
    await answer('Tirar card ativo');
    equal('confirmar tira o card ativo', currentCard(vaultState), null);

    const outside = path.join(fixture.renamedProjectPath, 'fora.md');
    fs.writeFileSync(outside, 'nota');
    fs.writeFileSync(renamedState, JSON.stringify({ ...readJson(renamedState), current_card: { name: 'fora', path: outside } }));
    await view.refresh();
    check('card ativo fora do quadro é apontado no painel', view.contentEl.textContent.includes('O card está fora do quadro'));

    const supportedState = fs.readFileSync(renamedState, 'utf8');
    fs.writeFileSync(renamedState, JSON.stringify({ ...JSON.parse(supportedState), version: '2.5' }));
    await view.refresh();
    const newerRow = projectRow('my_app');
    check('configuração de versão mais nova é explicada', newerRow.textContent.includes('versão mais nova'), newerRow.textContent);
    check('configuração de versão mais nova não oferece correção', !newerRow.textContent.includes('Corrigir configuração'));
    fs.writeFileSync(renamedState, supportedState);
    await view.refresh();
    openTab('Kanban');
  }

  async function checkCardCreation() {
    const createCard = async (title) => {
      notices.length = 0;
      view.contentEl.querySelector('.aob-button[aria-label="Novo card"]').click();
      const input = openModals.at(-1).contentEl.querySelector('input');
      input.value = title;
      input.dispatchEvent(new window.Event('input'));
      await answer('Criar');
    };
    const createdPath = 'board/1.not_started/Zeta novo.md';
    await createCard('Zeta: novo');
    check('criar card grava o arquivo na pasta escolhida', onDisk(createdPath));
    equal('card criado segue o template', parseFrontmatter(createdPath)?.work_type, 'implementation');

    fs.writeFileSync(absolute(createdPath), 'conteúdo do usuário');
    await createCard('Zeta novo');
    check('nome repetido ao criar é avisado', noticed('Já existe um arquivo'), notices.join());
    const { create } = vault;
    vault.create = async () => {
      throw new Error('disco cheio');
    };
    await createCard('Eta novo');
    vault.create = create;
    check('falha ao criar o card é avisada', noticed('Não foi possível criar "Eta novo": disco cheio'), notices.join());
    equal('nome repetido ao criar não sobrescreve', fs.readFileSync(absolute(createdPath), 'utf8'), 'conteúdo do usuário');
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
