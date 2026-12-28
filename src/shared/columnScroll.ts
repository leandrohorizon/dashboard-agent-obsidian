export type ScrollDirection = 'previous' | 'next';

const TOLERANCE = 1;

export function columnScrollTarget(
  columnLefts: readonly number[],
  current: number,
  maximum: number,
  direction: ScrollDirection,
): number {
  if (direction === 'next') {
    const next = columnLefts.find((left) => left > current + TOLERANCE);
    return Math.min(next ?? maximum, maximum);
  }
  const previous = columnLefts.filter((left) => left < current - TOLERANCE).pop();
  return Math.max(previous ?? 0, 0);
}

export function canScrollColumns(current: number, maximum: number, direction: ScrollDirection): boolean {
  return direction === 'next' ? current < maximum - TOLERANCE : current > TOLERANCE;
}
