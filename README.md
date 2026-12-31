# Agent Obsidian Dashboard

Plugin de Obsidian que centraliza a operação do fluxo de cards do
[Agent Obsidian](https://github.com/leandrohorizon/agent_obsidian): Kanban por
pasta, lista com filtros, painel de `current_card` por projeto e ações de copiar
comando.

## Princípio

O plugin **lê** o board e os `.agent_obsidian` e **não executa** comando do fluxo
nem move card entre pastas. As escritas no state são manutenção (reparo
idempotente), limpeza de `current_card` e ativação do card do projeto — as duas
últimas sempre com confirmação quando substituem algo, relendo o arquivo antes de
gravar. Também cria card novo a partir do template do `work_type` escolhido.

Não conhece agente de IA nenhum: o comando sugerido é dado de configuração.

## Instalação

O jeito recomendado é o instalador do vault `agent_obsidian`: na raiz do vault, rode `./install.sh` (ou `.\install.ps1` no Windows). Ele clona este repositório ao lado do vault, compila a partir de `origin/main` e instala o plugin em `.obsidian/plugins/` sem tocar no `data.json`. Use `--dry-run` para ver o plano antes.

Instalação manual:

```bash
git clone https://github.com/leandrohorizon/dashboard-agent-obsidian.git
cd dashboard-agent-obsidian
npm ci
npm run build
```

Copie `main.js`, `manifest.json` e `styles.css` para
`<vault>/.obsidian/plugins/dashboard-agent-obsidian/` e habilite em
`Settings` → `Community plugins`.

Requer Obsidian desktop (o plugin lê o `.agent_obsidian` por caminho absoluto,
fora do vault) e Node.js 20+ para build.

## Desenvolvimento

```bash
npm run watch     # rebuild contínuo
npm run verify    # typecheck + testes unitários + build + teste de integração
npm test          # verificações das funções puras
npm run smoke     # verificações de integração contra um vault de exemplo
```

O teste de integração carrega o `main.js` gerado com um `obsidian` stub, então
bundle desatualizado quebra a verificação. O vault de exemplo é criado numa pasta
temporária por `test/fixtureVault.cjs` e apagado no fim: nenhum vault real é lido.

## Configuração

`Settings` → `Dashboard do Agent Obsidian`:

| Campo | Conteúdo |
|---|---|
| Raízes | diretórios cujos **filhos diretos** são projetos |
| Projetos incluídos manualmente | projetos fora das raízes |
| Projetos ignorados | pastas que ficam fora do painel |
| Owner padrão | login do GitHub gravado em `owner:` nos cards criados pelo dashboard |
| Ações de copiar | lista JSON com `id`, `label`, `states`, `text` e `onlyWithPr` opcional |

Raízes, projetos incluídos e projetos ignorados são listas de pastas: cada linha
tem um botão de remover e **Adicionar pasta…** abre o seletor de pasta do
sistema. Pasta repetida é ignorada com aviso e cada mudança é salva na hora. Se o
seletor nativo não estiver disponível na versão do Obsidian, a linha mostra um
campo de texto com o botão **Adicionar**.

### Projetos do painel

A fonte de projetos é o **índice** do Agent Obsidian,
`<vault>/condensed memory/projects/index.json`: uma lista `[{name, path, repo}]`
com **todas** as pastas das raízes (sem worktrees), os projetos incluídos
manualmente e o `repo` normalizado como `host/owner/repo` (vazio para pasta sem
Git ou sem remote). O formato está em `condensed memory/README.md` §Índice de
projetos, no vault.

- O índice é gerado pelo `scripts/index_projects.py` do vault, que lê as raízes e
  as listas destas settings, e é refeito automaticamente pelo
  `resolve_card_project.py` quando o `repo:` de um card não está nele. O plugin
  só lê o arquivo: não executa nenhum dos dois.
- Pastas sem `.agent_obsidian` também aparecem, com o badge **sem state**,
  depois das que têm state. Ativar um card numa delas cria o state, com
  confirmação.
- Projetos ignorados saem do painel; projetos incluídos manualmente que não estão
  no índice entram mesmo assim.
- Projeto clonado depois da última indexação só aparece depois de reindexar.
  Entradas com forma inválida ou pasta que não existe mais são descartadas, com
  um aviso no painel de Projetos.

Sem índice, ou com índice ilegível ou que não é uma lista, o plugin varre as
raízes como antes: só entram as pastas com `.agent_obsidian` na raiz.

### Ações de copiar

Cada ação copia um texto para a área de transferência; quem executa é a CLI do
agente. As ações padrão dos comandos do fluxo copiam o **caminho absoluto** do
card em formato posix (`{{path}}`), para não depender da busca por nome:

```json
{ "id": "work-on-card", "label": "trabalhar no card", "states": ["2.in_progress"], "text": "/work-on-card \"{{path}}\"" }
```

Placeholders disponíveis: `{{path}}`, `{{name}}`, `{{link}}`, `{{wikilink}}`,
`{{pr}}`, `{{pr_url}}`, `{{project}}`, `{{feature}}` e `{{branch}}`.
`{{project}}` é o `repo:` do card normalizado (`github.com/owner/repo`).

**Copiar nome e link do PR** não é uma ação configurável: aparece em todo card com
`pr_url` e copia `nome do card -> link do PR`. Uma ação antiga com o texto
`{{pr}} -> {{pr_url}}`, salva nas settings, é ignorada para não repetir o item.

## Abrir o card e ações

Clicar num card (no Kanban ou na lista) abre a nota dele numa aba dividida à
direita do dashboard. Os próximos cliques reaproveitam a mesma aba; se ela foi
fechada, uma nova é criada. A nota abre do jeito padrão do Obsidian (o modo de
leitura ou edição e o foco seguem a sua configuração). Com o dashboard numa barra
lateral ou numa janela separada, o card abre numa aba nova da área principal.

As ações do card ficam em dois lugares, com os mesmos itens:

- **Menu do card:** o botão **⋯** no card, ou o botão direito sobre ele, abre o
  menu com **Abrir ao lado**, **Mover para…** (os outros estados), as ações de
  copiar do estado, **Ativar neste projeto**, **Copiar nome e link do PR** e
  **Abrir PR**. Os mesmos itens aparecem no menu **⋯** da própria nota e no explorador de arquivos.
- **Barra no topo da nota:** toda nota de card (arquivo em `board/`) ganha uma
  faixa acima do conteúdo com o estado, as tarefas feitas, o aviso de validação
  e os botões **Mover para…**, **Copiar comando**, **Ativar neste projeto**,
  **Copiar nome e link do PR** e **Abrir PR**.

O menu e a barra só aparecem com o dashboard aberto: é ele que lê o board e os
projetos. Os demais dados do card (feature, tipo, datas, dependências) estão nas
Propriedades da nota.

## Filtros

Kanban e lista compartilham a mesma barra: projeto, feature, **tipo**, **owner**,
estados, texto (título e `Descrição`), data e ordenação.

- **Projeto, Feature, Tipo e Owner** são um botão cada, que resume o filtro
  ("Projeto", "Projeto: alpha", "Projeto: 2 selecionados", "Owner: está vazio")
  e fica destacado quando ativo. O botão abre um popover com o operador
  (Contém, Não contém, Está vazio, Não está vazio), uma busca e a lista de
  valores com seleção múltipla; **Limpar** zera aquele filtro. Muda na hora;
  fecha com clique fora ou Escape. Esses quatro filtros ficam salvos nas
  settings (`filters`).
- **Um filtro restringe a lista dos outros:** com um projeto marcado, Feature,
  Tipo, Owner e Origem só oferecem valores que existem nos cards dele, e
  vice-versa. O filtro não restringe a própria lista, e valor já marcado continua
  nela para poder ser desmarcado. Estados, texto e data não mudam as listas.
- **Estados** mostra "todos" ou "N de M" e abre a lista de estados com
  **todos** e **nenhum**; o Kanban só desenha as colunas marcadas.
- **Tipo** é o `work_type` do card. Card sem `work_type` conta como
  `implementation`; valor fora dos cinco tipos aparece no filtro como está e vira
  erro na validação do card. O badge do tipo só aparece nos cards que não são
  `implementation`.
- **Owner** é o `owner:` do card; vazio, vale o `pr_author` gravado pelo
  `/review-pr`, para os cards antigos entrarem no filtro sem migração. **Está
  vazio** lista os cards sem nenhum dos dois. A ordenação também aceita owner.
- O card criado pelo dashboard recebe o **Owner padrão** das settings quando o
  template tem a chave `owner:`; o plugin não executa `gh` para descobrir o login.

## Ativar card

No menu do card ou na barra da nota, **Ativar neste projeto** grava `current_card` no
`.agent_obsidian` do projeto dono. O projeto é resolvido pelo repositório: o
`repo:` do card e o repo de cada projeto — o do índice ou, sem índice, o remote
do `.git/config` — são normalizados como `host/owner/repo`, com a mesma regra do
`normalize_repo_slug()` do vault, então URL SSH e HTTPS do mesmo repositório
casam. Quando mais de um projeto aponta para o mesmo repositório, o nome da pasta
decide entre eles. Nenhum projeto com o repositório do card deixa a opção
desabilitada: o nome da pasta nunca resolve sozinho.

Card sem `repo:` não mostra a opção. Ela fica desabilitada — na barra, com o
motivo ao passar o mouse — quando nenhuma pasta com esse repositório é
encontrada, o state é JSON inválido ou de versão futura, o card já é o ativo, ou
o caminho do card cai fora do board do vault declarado no state.

Quando o projeto dono ainda não tem `.agent_obsidian` — uma pasta **sem state**
do índice ou, sem índice, uma pasta sob as raízes cujo remote seja o do card —, o
plugin oferece **criar** o state ali, com confirmação, já com o card ativo.

Ativar grava **somente** `current_card`: os outros campos são preservados como
estão, inclusive quando o painel de Projetos sinaliza que o state precisa de
reparo — reparo é ação própria, não efeito colateral de ativar.
