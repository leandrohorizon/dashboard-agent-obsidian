import { canScrollColumns, columnScrollTarget, type ScrollDirection } from '../shared/columnScroll';

const BUTTONS: ReadonlyArray<{ direction: ScrollDirection; symbol: string; label: string }> = [
  { direction: 'previous', symbol: '‹', label: 'Coluna anterior' },
  { direction: 'next', symbol: '›', label: 'Próxima coluna' },
];

export class ColumnScroller {
  private readonly area: HTMLElement;
  private readonly buttons = new Map<ScrollDirection, HTMLButtonElement>();
  private pendingLeft: number | null = null;

  constructor(parent: HTMLElement, area: HTMLElement) {
    this.area = area;
    for (const { direction, symbol, label } of BUTTONS) {
      const button = parent.ownerDocument.createElement('button');
      button.className = `aob-column-scroll is-${direction}`;
      button.textContent = symbol;
      button.setAttribute('aria-label', label);
      button.addEventListener('click', () => this.scroll(direction));
      parent.appendChild(button);
      this.buttons.set(direction, button);
    }
    area.addEventListener('scroll', () => this.update());
    area.addEventListener('scrollend', () => {
      this.pendingLeft = null;
    });
    this.update();
  }

  update(): void {
    for (const [direction, button] of this.buttons) {
      button.hidden = !canScrollColumns(this.area.scrollLeft, this.maximum, direction);
    }
  }

  private get maximum(): number {
    return this.area.scrollWidth - this.area.clientWidth;
  }

  private scroll(direction: ScrollDirection): void {
    const areaLeft = this.area.getBoundingClientRect().left - this.area.scrollLeft;
    const columnLefts = Array.from(this.area.querySelectorAll('.aob-column')).map(
      (column) => column.getBoundingClientRect().left - areaLeft,
    );
    const current = this.pendingLeft ?? this.area.scrollLeft;
    const target = columnScrollTarget(columnLefts, current, this.maximum, direction);
    if (target === current) return;
    this.pendingLeft = target;
    this.area.scrollTo({ left: target, behavior: 'smooth' });
  }
}
