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

/** One relation to write after the rows: the pm option and its value. */
export interface OpenLink {
  /** The row that names it. */
  line: number;
  option: "--parent" | "--blocked-by" | "--dep";
  /** The name in the file and the value that it stands for; none when that row did not become an item. */
  name: string;
  value?: string;
}

/** A relation that waits. A later row of the same item replaced its reason: then it still blocks if it names a row. */
type WaitingLink = Omit<OpenLink, "value"> & { replaced?: true };

/** The names in a `blockers` cell, each one once and in their order. */
export const blockerNames = (cell: string): string[] => [...new Set(cell.split(/[,;|\s]+/).filter(Boolean))];

/** The ids of all items that block an item. */
export const blockersOf = ({ dependencies }: { dependencies?: Array<{ id?: string; kind: string }> | null }): string[] =>
  [...new Set((dependencies ?? []).flatMap(({ id, kind }) => id && kind === "blocked_by" ? [id] : []))];

/**
 * Why pm refused an update, in one line.
 *
 * @param update - The finished process.
 * @param ended - Says how it ended without an exit status; then nobody knows what was written.
 * @returns The reason, or nothing after a success.
 */
export function refusalReason({ status, stderr }: { status: number | null; stderr: string }, ended: () => string): string | undefined {
  if (status === 0) return undefined;
  if (status === null) return `${ended()}; it may be there already`;
  return (/^What happened:\s+(.*)$/m.exec(stderr)?.[1] ?? stderr.trim().split("\n")[0]!).replace(/^Error: /, "").trim();
}

/**
 * Choose the links to write to an item.
 *
 * pm tells the same blocker from two sources apart, so a blocker that the item
 * has already, or gets as its `blocked_by`, is not added once more.
 *
 * @param links - The links of the item.
 * @param present - The blockers that it has now, or nothing when it could not be read.
 * @returns The links to write, and those that cannot be written with the reason.
 */
export function chooseLinks(links: readonly OpenLink[], present: readonly string[] | undefined): { write: OpenLink[]; leftOut: Array<[OpenLink, string]> } {
  const write: OpenLink[] = [], leftOut: Array<[OpenLink, string]> = [];
  const reason = links.find(({ option }) => option === "--blocked-by")?.value;
  for (const link of links) {
    if (link.value === undefined) leftOut.push([link, "that row was not imported"]);
    else if (link.option !== "--dep") write.push(link);
    else if (link.value === reason) continue;
    else if (!present) leftOut.push([link, "the item could not be read"]);
    else if (!present.includes(link.value)) write.push(link);
  }
  return { write, leftOut };
}

/** What one import knows about the rows of its file. */
export class FileLinks {
  /** The `id` cells so far, and whether these are all of the file. */
  readonly #rows: Set<string>;
  readonly #all: boolean;
  readonly #items = new Map<string, string>();
  /** By item, because two rows of one key are one item. */
  readonly #later = new Map<string, WaitingLink[]>();

  /** @param names - The `id` cells of all rows, or none when the file is read row by row. */
  constructor(names?: Iterable<string>) {
    this.#rows = new Set([...names ?? []].filter(Boolean));
    this.#all = names !== undefined;
  }

  /** Learn the `id` cell of a row, also when the row is not imported. */
  see(name: string): void { if (name) this.#rows.add(name); }

  /**
   * The value to write with a row, or nothing when the relation has to wait.
   *
   * A relation waits for a row that is no item yet, and while more rows can
   * follow, for any unknown name. An existing item also waits with relations to
   * rows that are items: its parent may still be below it, until that one moves.
   */
  now(name: string | undefined, existing: boolean): string | undefined {
    if (!name) return undefined;
    if (this.#rows.has(name)) return existing ? undefined : this.#items.get(name);
    return this.#all ? name : undefined;
  }

  /** Remember the item of a row, and those of its relations that were not written with it. A later row of the same item decides about parent and reason. */
  add(line: number, name: string, item: string, { parent, blocked_by, blockers }: RowLinks, existing: boolean): void {
    const waits = (cell: string | undefined) => cell !== undefined && this.now(cell, existing) === undefined;
    const links = (this.#later.get(item) ?? []).filter(({ option }) => !parent || option !== "--parent")
      .map((link): WaitingLink => blocked_by && link.option === "--blocked-by" ? { ...link, option: "--dep", replaced: true } : link);
    if (waits(parent)) links.push({ line, option: "--parent", name: parent! });
    if (waits(blocked_by)) links.push({ line, option: "--blocked-by", name: blocked_by! });
    links.push(...blockers.map((blocker): WaitingLink => ({ line, option: "--dep", name: blocker })));
    if (links.length) this.#later.set(item, links); else this.#later.delete(item);
    if (name && !this.#items.has(name)) this.#items.set(name, item);
  }

  /** The relations that are left for each item, once every row was imported or not. */
  open(): Array<{ item: string; links: OpenLink[] }> {
    return [...this.#later].map(([item, waiting]) => {
      const links = new Map<string, OpenLink>();
      for (const { line, option, name, replaced } of waiting) {
        if (replaced && !this.#rows.has(name)) continue;
        const value = this.#rows.has(name) ? this.#items.get(name) : name;
        if (!links.has(`${option} ${name}`)) links.set(`${option} ${name}`, { line, option, name, value });
      }
      return { item, links: [...links.values()] };
    });
  }
}
