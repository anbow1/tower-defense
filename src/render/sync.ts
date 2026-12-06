/** Ids present in `current` but not in `existing`, and vice versa. */
export function diffIds(
  existing: Iterable<number>,
  current: Iterable<number>,
): { added: number[]; removed: number[] } {
  const had = new Set(existing);
  const has = new Set(current);
  const added: number[] = [];
  const removed: number[] = [];
  for (const id of has) {
    if (!had.has(id)) added.push(id);
  }
  for (const id of had) {
    if (!has.has(id)) removed.push(id);
  }
  added.sort((a, b) => a - b);
  removed.sort((a, b) => a - b);
  return { added, removed };
}