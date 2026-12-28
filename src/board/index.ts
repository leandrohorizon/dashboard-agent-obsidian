import { TFile, TFolder, type App } from 'obsidian';
import {
  CARD_STATES,
  DATE_FIELDS,
  type BoardCard,
  type CardState,
  type SectionMap,
} from '../shared/types';
import { CANONICAL_SECTIONS, countTasks, extractSection } from '../shared/text';
import { parseDateMap } from '../shared/dates';
import { normalizeStatus } from '../shared/status';
import { normalizeFeature } from '../shared/features';
import { normalizeRepo } from '../shared/repo';
import { normalizeOrigin, normalizeWorkType, resolveOwner } from '../shared/cardMeta';

export const BOARD_FOLDER = 'board';

export interface BoardScan {
  cards: BoardCard[];
  existingStates: CardState[];
}

function collectCardFiles(folder: TFolder): TFile[] {
  const files: TFile[] = [];

  for (const child of folder.children) {
    if (child instanceof TFolder) {
      for (const grandChild of child.children) {
        if (grandChild instanceof TFile && grandChild.extension === 'md') files.push(grandChild);
      }
      continue;
    }
    if (child instanceof TFile && child.extension === 'md') files.push(child);
  }

  return files;
}

function validHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/.test(value);
}

async function buildCard(app: App, file: TFile, state: CardState): Promise<BoardCard> {
  const content = await app.vault.cachedRead(file);
  const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter as
    | Record<string, unknown>
    | undefined;
  const stat = await app.vault.adapter.stat(file.path);

  const sections: SectionMap = {};
  for (const heading of CANONICAL_SECTIONS) sections[heading] = extractSection(content, heading);

  const tasks = countTasks(sections['Tarefas']);
  const repoRaw = typeof frontmatter?.repo === 'string' ? frontmatter.repo.trim() : '';
  const feature = normalizeFeature(frontmatter?.feature);
  const workType = normalizeWorkType(frontmatter?.work_type);
  const origin = normalizeOrigin(frontmatter?.origin);

  const prRaw = typeof frontmatter?.pr_url === 'string' ? frontmatter.pr_url.trim() : '';
  const prValid = prRaw !== '' && validHttpUrl(prRaw);

  return {
    path: file.path,
    basename: file.basename,
    state,
    repo: normalizeRepo(repoRaw),
    repoRaw,
    status: normalizeStatus(frontmatter?.status),
    feature: feature.value,
    featureInvalid: feature.invalid,
    workType: workType.value,
    workTypeInvalid: workType.invalid,
    owner: resolveOwner(frontmatter?.owner, frontmatter?.pr_author),
    origin: origin.value,
    originInvalid: origin.invalid,
    dates: parseDateMap(frontmatter, DATE_FIELDS),
    mtime: stat?.mtime ?? file.stat.mtime,
    pendingTasks: tasks.pending,
    doneTasks: tasks.done,
    totalTasks: tasks.total,
    prUrl: prRaw === '' ? null : prRaw,
    prInvalid: prRaw !== '' && !prValid,
    sections,
  };
}

export async function scanBoard(app: App): Promise<BoardScan> {
  const cards: BoardCard[] = [];
  const existingStates: CardState[] = [];

  for (const state of CARD_STATES) {
    const folder = app.vault.getAbstractFileByPath(`${BOARD_FOLDER}/${state}`);
    if (!(folder instanceof TFolder)) continue;
    existingStates.push(state);

    for (const file of collectCardFiles(folder)) {
      cards.push(await buildCard(app, file, state));
    }
  }

  return { cards, existingStates };
}

export function cardByPath(scan: BoardScan, path: string): BoardCard | undefined {
  return scan.cards.find((card) => card.path === path);
}
