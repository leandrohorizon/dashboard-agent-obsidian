import type { App, WorkspaceLeaf } from 'obsidian';

import { isCardNotePath } from '../shared/cardActions';

const BAR_CLASS = 'aob-note-bar';
const MARKDOWN_VIEW_TYPE = 'markdown';

export interface NoteBarSource {
  renderNoteBar(bar: HTMLElement, vaultPath: string): boolean;
}

interface FileViewParts {
  containerEl?: HTMLElement;
  contentEl?: HTMLElement;
  file?: { path: string } | null;
}

export class CardNoteBars {
  private readonly app: App;
  private readonly source: () => NoteBarSource | null;

  constructor(app: App, source: () => NoteBarSource | null) {
    this.app = app;
    this.source = source;
  }

  refresh(): void {
    const source = this.source();
    for (const leaf of this.app.workspace.getLeavesOfType(MARKDOWN_VIEW_TYPE)) this.refreshLeaf(leaf, source);
  }

  removeAll(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(MARKDOWN_VIEW_TYPE)) {
      removeBar((leaf.view as FileViewParts).containerEl);
    }
  }

  private refreshLeaf(leaf: WorkspaceLeaf, source: NoteBarSource | null): void {
    const view = leaf.view as FileViewParts;
    const container = view.containerEl;
    removeBar(container);

    const path = view.file?.path;
    if (source === null || container === undefined || path === undefined || !isCardNotePath(path)) return;
    if (view.contentEl === undefined || view.contentEl.parentElement !== container) return;

    const bar = container.ownerDocument.createElement('div');
    bar.className = BAR_CLASS;
    container.insertBefore(bar, view.contentEl);
    if (!source.renderNoteBar(bar, path)) bar.remove();
  }
}

function removeBar(container: HTMLElement | undefined): void {
  for (const bar of Array.from(container?.querySelectorAll(`:scope > .${BAR_CLASS}`) ?? [])) bar.remove();
}
