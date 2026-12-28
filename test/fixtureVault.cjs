const fs = require('fs');
const os = require('os');
const path = require('path');

const STATES = ['0.backlog', '1.not_started', '2.in_progress', '3.in_review', '4.done', '5.archived'];
const HOME_STATE = '2.in_progress';
const VAULT_REPO = 'https://github.com/user/my-vault';
const RENAMED_REPO = 'https://github.com/user/my-app';
const STATELESS_REPO = 'https://github.com/user/other-app';

const CARDS = {
  home: { state: HOME_STATE, title: 'Alpha painel', fields: { status: 'In Progress' } },
  renamedProject: {
    state: HOME_STATE,
    title: 'Beta painel',
    fields: { status: 'In Progress', repo: RENAMED_REPO, owner: 'ana', feature: 'login', origin: 'ai' },
    modifiedAt: '2019-06-01',
  },
  active: {
    state: HOME_STATE,
    title: 'Gama resumo',
    fields: { status: 'In Progress', repo: VAULT_REPO, owner: 'bia', feature: 'pagamento', origin: 'user', work_type: 'report' },
    description: 'fala de conciliação',
  },
  statelessProject: {
    state: '1.not_started',
    title: 'Delta painel',
    fields: { status: 'Not Started', repo: STATELESS_REPO, owner: 'bia', feature: 'extra' },
  },
  done: {
    state: '4.done',
    title: 'Epsilon pronto',
    fields: { status: 'Done', repo: VAULT_REPO, feature: 'login', work_type: 'epic' },
  },
};

function createFixtureVault() {
  const workspace = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'aob-smoke-')));
  const vaultPath = path.join(workspace, 'my_vault');
  const renamedProjectPath = path.join(workspace, 'app_folder');
  const statelessProjectPath = path.join(workspace, 'other-app');

  for (const state of STATES) fs.mkdirSync(path.join(vaultPath, 'board', state), { recursive: true });
  for (const card of Object.values(CARDS)) writeCard(vaultPath, card);
  writeCardTemplate(vaultPath);

  fs.mkdirSync(renamedProjectPath);
  fs.mkdirSync(statelessProjectPath);
  writeState(vaultPath, vaultPath, {
    name: CARDS.active.title,
    path: path.join(vaultPath, ...cardPath(CARDS.active).split('/')),
  });
  writeState(renamedProjectPath, vaultPath, null);
  writeProjectIndex(vaultPath, [
    { name: 'my_vault', path: vaultPath, repo: VAULT_REPO },
    { name: 'my_app', path: renamedProjectPath, repo: RENAMED_REPO },
    { name: 'other_app', path: statelessProjectPath, repo: STATELESS_REPO },
  ]);

  return {
    vaultPath,
    renamedProjectPath,
    statelessProjectPath,
    remove: () => fs.rmSync(workspace, { recursive: true, force: true }),
  };
}

function writeCard(vaultPath, card) {
  const frontmatter = Object.entries(card.fields).map(([key, value]) => `${key}: ${value}`);
  const target = path.join(vaultPath, ...cardPath(card).split('/'));
  fs.writeFileSync(
    target,
    ['---', ...frontmatter, '---', '', '### Descrição', card.description ?? 'texto', '', '### Tarefas', '- [ ] uma tarefa', ''].join('\n'),
  );
  if (card.modifiedAt !== undefined) fs.utimesSync(target, new Date(card.modifiedAt), new Date(card.modifiedAt));
}

function writeCardTemplate(vaultPath) {
  const directory = path.join(vaultPath, 'templates', 'card');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'implementation.md'),
    ['---', 'work_type: implementation', 'status:', 'feature:', 'created:', '---', '', '### Descrição', ''].join('\n'),
  );
}

function writeState(projectPath, vaultPath, currentCard) {
  fs.writeFileSync(
    path.join(projectPath, '.agent_obsidian'),
    JSON.stringify({ version: '2.0', vault_path: vaultPath, current_card: currentCard }),
  );
}

function writeProjectIndex(vaultPath, projects) {
  const directory = path.join(vaultPath, 'condensed memory', 'projects');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'index.json'), JSON.stringify(projects));
}

function cardPath(card) {
  return `board/${card.state}/${card.title}.md`;
}

module.exports = { CARDS, HOME_STATE, STATES, cardPath, createFixtureVault };
