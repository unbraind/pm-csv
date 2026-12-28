/**
 * Relations between the rows of one file.
 *
 * An export names a parent and blockers by their pm ids, and in another tracker
 * the same rows become items with new ids. A cell that holds the `id` of a row
 * of the file therefore means that row. A file of another tool can do the same
 * with its own keys (`--map "issue key=id"`). Every other value means an item
 * of the tracker, as before. When two rows have one id, it means the first.
 */

/** The cells of a row that can name other rows. */
export interface LinkedRow {
  parent?: string;
  /** One name, or a reason in words. */
  blocked_by?: string;
  /** Any number of names. */
  blockers?: string[];
}

/** The names in a `blockers` cell. */
export const blockerNames = (cell: string): string[] => [...new Set(cell.split(/[,;|\s]+/).filter(Boolean))];

/** The `blockers` cell of an item: the ids of all items that block it. */
export const blockersCell = ({ dependencies }: { dependencies?: Array<{ id?: string; kind: string }> | null }): string =>
  [...new Set((dependencies ?? []).flatMap(({ id, kind }) => id && kind === "blocked_by" ? [id] : []))].join(",");

/**
 * Order rows so that a row follows the rows that it names, because an item can
 * only point to one that exists. Rows without relations keep their order, and
 * in a circle the row that comes first in the file stays behind the others.
 *
 * @param rows - The relations of each row and its `id` cell.
 * @returns The indexes of all rows.
 */
export function linkOrder(rows: ReadonlyArray<LinkedRow & { id: string }>): number[] {
  const first = new Map<string, number>();
  rows.forEach(({ id }, index) => { if (id && !first.has(id)) first.set(id, index); });
  const targets = rows.map(({ parent = "", blocked_by = "", blockers = [] }) => [parent, blocked_by, ...blockers].flatMap((name) => first.get(name) ?? []));
  const order: number[] = [], seen = new Set<number>();
  for (const start of rows.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    for (const path = [start]; path.length;) {
      const next = targets[path.at(-1)!]!.find((index) => !seen.has(index));
      if (next === undefined) order.push(path.pop()!);
      else { seen.add(next); path.push(next); }
    }
  }
  return order;
}

/**
 * Point the relations of a row to items.
 *
 * @param row - The relations as the row names them.
 * @param items - The items by the `id` cells of the rows that are imported already.
 * @param tracker - The blockers of each item of the tracker before the import; asked only for a row with blockers.
 * @param own - The item that the row updates.
 * @returns The relations with item ids, without blockers that the item has already, and the blockers that nobody knows.
 */
export function resolveLinks(row: LinkedRow, items: ReadonlyMap<string, string>, tracker: () => ReadonlyMap<string, readonly string[]>, own?: string): { row: LinkedRow; unknown: string[] } {
  /** The item of a row, or the value itself. */
  const item = (name: string | undefined) => items.get(name ?? "") ?? name;
  const parent = item(row.parent), blocked_by = item(row.blocked_by);
  if (!row.blockers?.length) return { row: { parent, blocked_by }, unknown: [] };
  const known = tracker(), present = new Set([blocked_by, ...own ? known.get(own) ?? [] : []]);
  const unknown = row.blockers.filter((name) => !items.has(name) && !known.has(name));
  const blockers = row.blockers.filter((name) => !unknown.includes(name)).map((name) => item(name)!).filter((id) => !present.has(id));
  return { row: { parent, blocked_by, ...(blockers.length ? { blockers } : {}) }, unknown };
}
