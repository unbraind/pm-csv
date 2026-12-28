/**
 * Relations between the rows of one file.
 *
 * An export names a parent and blockers by their pm ids, and in another tracker
 * the same rows become items with new ids. A cell that holds the `id` of a row
 * of the file therefore means that row. A file of another tool can do the same
 * with its own keys (`--map "issue key=id"`). Every other value means an item
 * of the tracker, as before. When two rows have one id, it means the first.
 *
 * A row can name a later one, and rows can name each other. So each row first
 * becomes an item, and the relations to later rows follow when all of them are.
 */

/** The relations of a row as its cells name them. */
export interface RowLinks {
  parent?: string;
  /** One name, or a reason in words. */
  blocked_by?: string;
  /** Any number of names. */
  blockers: string[];
}

/** Relations to write after the rows, with item ids. */
export interface OpenLinks {
  line: number;
  item: string;
  /** The values of the pm options --parent, --blocked-by and of each blocker. */
  parent?: string;
  blockedBy?: string;
  blockers: string[];
  /** Named rows that did not become items. */
  missing: string[];
}

/** The names in a `blockers` cell. */
export const blockerNames = (cell: string): string[] => [...new Set(cell.split(/[,;|\s]+/).filter(Boolean))];

/** The ids of all items that block an item. */
export const blockersOf = ({ dependencies }: { dependencies?: Array<{ id?: string; kind: string }> | null }): string[] =>
  [...new Set((dependencies ?? []).flatMap(({ id, kind }) => id && kind === "blocked_by" ? [id] : []))];

/** What one import knows about the rows of its file. */
export class FileLinks {
  readonly #rows: ReadonlySet<string>;
  readonly #items = new Map<string, string>();
  readonly #later: Array<RowLinks & { line: number; item: string }> = [];

  /** @param names - The `id` cells of all rows, also of those that will not be imported. */
  constructor(names: Iterable<string>) {
    this.#rows = new Set([...names].filter(Boolean));
  }

  /** The value to write with a row: the item of a named row, nothing while that row is no item yet, or the value itself. */
  now(name: string | undefined): string | undefined {
    return name && this.#rows.has(name) ? this.#items.get(name) : name;
  }

  /** Whether a name means a row that is no item yet. */
  #waits(name: string | undefined): boolean {
    return name !== undefined && this.#rows.has(name) && !this.#items.has(name);
  }

  /** Remember the item of a row, and those of its relations that could not be written with it. */
  add(line: number, name: string, item: string, { parent, blocked_by, blockers }: RowLinks): void {
    const open = { ...(this.#waits(parent) ? { parent } : {}), ...(this.#waits(blocked_by) ? { blocked_by } : {}) };
    if (Object.keys(open).length || blockers.length) this.#later.push({ line, item, blockers, ...open });
    if (name && !this.#items.has(name)) this.#items.set(name, item);
  }

  /** The relations that are left, once every row was imported or not. */
  open(): OpenLinks[] {
    return this.#later.map(({ line, item, parent, blocked_by, blockers }) => ({
      line, item, parent: this.now(parent), blockedBy: this.now(blocked_by), blockers: blockers.flatMap((name) => this.now(name) ?? []),
      missing: [parent, blocked_by, ...blockers].filter((name) => this.#waits(name)) as string[],
    }));
  }
}
