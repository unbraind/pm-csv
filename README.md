# pm-csv

pm-csv lets [pm-cli](https://github.com/unbraind/pm-cli) users import spreadsheet rows as work items and export items as CSV. It also provides a programmatic importer.

## Installation

Open a new terminal in a folder outside any pm project and any Git repository, and use it for every block in this guide.

```bash
unset PM_PATH PM_AUTHOR
mkdir pm-csv-demo && cd pm-csv-demo &&
  pm init demo --author agent-a --defaults --agent-guidance skip &&
  pm package install npm:pm-csv --project
```

To repeat the guide, delete `pm-csv-demo`, open a new terminal and start again with the setup.
Use the `npm:` prefix to install the built package from the registry. For a global install, use `pm package install npm:pm-csv --global`.

This block prepares the demo by creating an item and exporting it to a CSV file.

```bash
pm create --title "Draft release notes"
pm csv export --columns title,status,priority --output tasks.csv
```

Copy the `id` value from the `pm create` output to look up that item with `pm get <id>`.
For a real import, use your own CSV in place of `tasks.csv`.

## Commands

| Command | Input and behavior |
|---|---|
| `pm csv import <file>` | Import a required CSV file; `--dry-run` previews without writes. |
| `pm csv-import import <file>` | Same required file, flags, implementation and results as `csv import`. |
| `pm csv validate <file>` | Validate a CSV file without writes. |
| `pm csv admit <file>` | Stream bounded initial/full validation, counts, widths and mutation upper bounds without writes. |
| `pm csv export` / `pm csv-export export` | Export tracker items as CSV. |
| `pm csv schema describe <file>` | Propose a reusable versioned table schema with `--output schema.json`. |
| `pm csv schema preview <file> --schema schema.json` | Refuse changed dialect, columns, domains or target contracts without writes. |
| `pm csv schema import <file> --schema schema.json` | Negotiate before importing through the existing mutation core; `--dry-run` is read-only. |

### Bounded import admission

```bash
pm csv admit tasks.csv --json
pm csv import tasks.csv --atomic --admission --key title --json
```

Use `--initial-rows 1000` with `admit` to inspect a prefix of a large file.
Add `--dry-run` to preview without writing. The first keyed import creates a CSV
copy of the demo item. The original seed item has no CSV key.

Full admission reports exact row counts, column widths, mutation upper bounds
and explicit resource limits. Initial observations report prefix counts and never
authorize apply. A million-row regression runs below a fixed 128 MiB heap cap;
atomic application separately requires at most 1,000 rows and 8 MiB. The opt-in
import guard finishes full validation and binds the captured source bytes before
any mutation, so an invalid final row refuses the entire admitted import.

The typed SDK, limit/refusal tables and an example are in
[bounded import admission](https://github.com/unbraind/pm-csv/blob/main/docs/import-admission.md). All admission commands work
without git. SDK transaction coordination does not isolate ordinary SDK/CLI
writers; the remaining target read/write window is documented there.

### Versioned table schema negotiation

Save a reviewed mapping once and reuse it without silently reinterpreting a
changed spreadsheet. Renamed/reordered columns, dialect changes and widened
value domains refuse with typed remedies. Quoting, BOM and delimiter information
is retained in a version 1 JSON artifact; agent receipts contain compact counts
and a revision hash, with native TOON/JSON output.

```bash
pm csv schema describe tasks.csv --output tasks.schema.json
pm csv schema preview tasks.csv --schema tasks.schema.json --json
pm csv schema import tasks.csv --schema tasks.schema.json --key title --json
```

The schema import updates the CSV copy using the same key. Use `--delimiter
semicolon` or `--auto-map` with `describe` for semicolon-separated files or
familiar alternate headers.
See the [protocol and typed SDK example](https://github.com/unbraind/pm-csv/blob/main/docs/table-schema.md)
for domain rules, artifact review, size limits, refusals and partial-write boundaries.

### `pm csv import <file>`

Read a CSV file and create or update pm items.

If any row mutation fails, the command exits nonzero and reports the error
count, imported/updated/skipped counts, and row errors. Non-atomic imports
continue with later rows; successful writes remain in the tracker. This also
applies to `csv-import import` and configured importers.

Validate the demo CSV, then re-import it with the same key to update the CSV copy.

```bash
pm csv validate tasks.csv --json
pm csv import tasks.csv --key title --strict
```

**Column ownership on keyed updates:** an absent header means “do not touch”.
Empty cells also leave existing values alone. A nonempty cell sets a supported
field; `none` or `null` (case-insensitive) explicitly clears a supported nullable scope
field: `parent`, `assignee`, `sprint`, `release` or `blocked_by`. Tags are additive;
`blocked_by` adds a blocker without deleting other dependency edges. Custom fields
are export-only and remain unchanged on import. Thus a title-only `--key title`
reimport preserves status, assignment, planning fields, body, links and custom data.
New items explicitly suppress implicit focus parents and planning defaults.
Spreadsheet edit sessions have their own documented explicit-clear contract.
Replay compares command values through SDK field normalization: local parents such
as `abcd`, `#ABCD` and `pm-abcd` resolve using the tracker prefix; provider locators
retain their native spelling. Assignment/planning whitespace and clear aliases
follow native command semantics. Stored edit-session values instead use SDK document
canonicalization, preserving literal strings such as `none`.

**Flags**

| Flag | Type | Default | Description |
|---|---|---|---|
| `--delimiter <char>` | string | `,` | Field delimiter, or alias `tab` / `comma` / `semicolon` / `pipe` |
| `--map <col=field>` | string | — | Remap a CSV header to a pm field (repeatable, comma-joined), e.g. `--map 'Summary=title'` |
| `--auto-map` | boolean | false | Auto-map common third-party headers when unambiguous (e.g. `summary -> title`, `owner -> assignee`) |
| `--key <field>` | string | — | Dedup key column: a re-import **updates** the matching item instead of creating a duplicate |
| `--encoding <enc>` | string | `utf-8` | Source file encoding: `utf-8` \| `utf16le` \| `latin1` (Windows-1252, older Excel files). A file that does not fit is refused before anything is written; only a pipe with `--stream` can be read just once, so rows before the wrong letter stay |
| `--source <label>` | string | — | Record an import-provenance label in the `csv_source` field of created/updated items |
| `--status <filter>` | string | — | Import **only** rows whose (normalized) status matches; non-matching rows are skipped |
| `--type <type>` | string | — | Import **only** rows whose type matches (case-insensitive) |
| `--priority <n>` | integer | — | Import **only** rows whose integer priority equals this value |
| `--strict` | boolean | false | Abort before writing if validation finds missing titles, unknown statuses, invalid/out-of-range priorities, or duplicate mapped columns. Needs a file: a pipe can be read only once and is refused |
| `--skip-headers` | boolean | false | Read a file without a header row using the standard positional order shown by `pm csv import --help` |
| `--stream` | boolean | false | Read rows incrementally. Incompatible with `--atomic` |
| `--dry-run` | boolean | false | Preview what would be imported without writing any data |
| `--admission` | boolean | false | Finish bounded full validation and enforce atomic row/byte budgets before application; requires `--atomic` |
| `--atomic` | boolean | false | Use one SDK-coordinated, crash-recoverable transaction. On failure, attempt best-effort create compensation; pre-existing updates restore captured prior values unless a conflict prevents safe compensation. Inspect and reconcile any marked orphan before retrying. Incompatible with `--stream` |

Use `--encoding latin1` for Windows-1252 exports from older versions of Excel.
Excel's “CSV UTF-8” export uses the default encoding.

#### Strict import gate

Default imports remain lenient for messy spreadsheets: empty titles are skipped,
unknown statuses fall back to `open`, and non-numeric priorities are ignored. Add
`--strict` when the CSV is expected to be a production source of truth. In
strict mode the importer runs the same parser as `pm csv validate` before any
write, then aborts on row-level data issues or duplicate mapped columns so a bad
file cannot partially mutate the pm store.

#### Atomic, crash-recoverable import (`--atomic`)

By default, `csv import` creates items one row at a time. If a row fails
mid-import, the rows already written stay in the tracker — a partial,
non-atomic state — and concurrent agents can interleave writes. `--atomic`
wraps the whole row set in a single
`commitWorkspaceTransaction` primitive: mutations are serialized under one
workspace writer lock and recorded in a crash-recoverable journal.

- **Failure compensation:** if any row fails, the coordinator attempts
  reverse-order, best-effort compensation for creates by closing them with
  reason `atomic csv import rolled back`, rolls back the transaction journal,
  and exits non-zero with a reconciliation warning. A failed close deliberately
  retains both transaction markers so an operator can inspect and reconcile the
  open orphan by transaction id before retrying. Before each update, a version 2
  compensation record stores the complete prior item document and verified
  history boundary. On failure, an append-only restore recovers prior values,
  including absent versus empty metadata, tags, dependencies, body, and lifecycle
  side effects. A second guarded phase preserves stored empty fields that the
  SDK canonicalizes away; its completion receipt makes that phase resumable.
  Only `updated_at` advances to record the compensation. See
  [the compensation design and validation](https://github.com/unbraind/pm-csv/blob/main/docs/atomic-compensation.md).
- **Concurrent writer safety:** compensation checks the history boundary and
  current state while holding the SDK item lock. Any intervening mutation
  outside this batch refuses restoration, including edits to unrelated fields.
  The journal remains compensating with its prior values intact; inspect and
  reconcile the conflict before retrying. The workspace transaction lock
  serializes atomic imports; ordinary item writers use their item locks.
- **Crash-recoverable / resumable:** the transaction id is stable and derivable
  from the resolved file path and parsed content fingerprint, so re-running the
  same unchanged `--atomic` import resumes from the durable journal while edited
  content receives a fresh transaction id.
  Resume/compensation matching is **per-row-precise**: every item this
  transaction writes is stamped with a per-row ownership marker
  `csv-txrow:<transactionId>#<rowIndex>` (plus a batch-level
  `csv-tx:<transactionId>` marker for scanning). Creates resume from these
  markers; updates also inspect immutable history. Versioned journal step ids
  preserve the original operation and update target even if another writer
  removes the CSV tags. This means a
  CSV with **duplicate titles or duplicate keys** is handled correctly — a row
  is only skipped when its exact rowIndex was already applied, never because a
  same-titled/same-keyed sibling happens to match.
- **In-batch duplicate `--key` guard:** when `--key` is set, two rows in the same
  file that share a key which does NOT already exist in the tracker would both
  plan as a create (the key index is not updated during planning). The atomic
  planner tracks keys claimed by earlier planned creates in the same run and
  **skips a later duplicate with a clear per-row warning** (counted in
  `skipped`), so only one item is created per new key. Rows whose key already
  exists in the tracker still update normally.
- **Parity:** `--atomic` writes each row like the non-atomic path, through the
  client of the running pm.
- **Incompatible with `--stream`:** an unbounded stream cannot be committed as
  one bounded transaction, so `--atomic --stream` fails fast with a usage
  error.
- **Create compensation uses `close`, not `delete`**, to avoid the known history-
  resurrection issue, so compensated items remain in the tracker as closed
  items rather than being erased. Update compensation restores the pre-update
  document through the SDK mutation primitive, retaining immutable history.
  Versioned step ids refuse legacy in-flight journals before mutation instead
  of guessing missing prior values. Replaying a restore after a crash is a
  no-op, and reverse-order compensation supports multiple rows for one item.
  A terminal row interrupted between update and close is compensated on restart
  before a fresh attempt; it is never treated as a completed row.
  A failed compensation reports remaining work for operator reconciliation.

Run the same `--atomic` command to resume an unchanged interrupted import.
Use `--source q2` to record a provenance label.

#### Row filtering on import

`--status`, `--type` and `--priority` filter the CSV rows **before** any items
are created — non-matching rows are skipped, never written. They mirror the
`csv export` filter semantics exactly (status is normalized through the same
alias table, so `--status open` matches a row whose status cell is `todo`).
Combine flags to require every criterion, for example `--type Feature --priority 1`.
The result reports how many rows the filters skipped.

**Required column:** `title`

**Optional columns:** `type`, `status`, `priority`, `tags`, `deadline`, `body`, `parent`, `assignee`, `sprint`, `release`, `blocked_by`, `description`, `close_reason`, `completed_at`

---

### `pm csv validate <file>`

Parse a CSV and report data-quality issues **without importing**. Exits non-zero
(usage error) when there is a structural problem (no `title` column after `--map`
or an empty file); otherwise exits `0` even when it reports row-level warnings.

The report includes: row count, detected columns, mapped columns (after `--map`),
whether the required `title` column is present, duplicate mapped columns, and
counts of rows missing a title, rows with an unrecognized status, rows with a
non-integer priority, and rows with a priority outside pm's `0..4` range.

`--auto-map` applies the same alias vocabulary as import, then validates against
the effective mapped headers.

**Flags**

| Flag | Type | Default | Description |
|---|---|---|---|
| `--delimiter <char>` | string | `,` | Field delimiter, or alias `tab` / `comma` / `semicolon` / `pipe` |
| `--map <col=field>` | string | — | Remap a CSV header to a pm field before validating |
| `--auto-map` | boolean | false | Auto-map common third-party headers when unambiguous before validating |
| `--encoding <enc>` | string | `utf-8` | Source file encoding: `utf-8` \| `utf16le` \| `latin1` (Windows-1252, older Excel files). A file that does not fit is refused before anything is written; only a pipe with `--stream` can be read just once, so rows before the wrong letter stay |
| `--json` | boolean | false | Emit the report as JSON |

---

### `pm csv export`

Export all pm items (or a filtered subset) to CSV. Without `--output` the CSV is returned in the command result object.

Every export, upsert index, and atomic-resume scan reads the whole tracker with
canonical `pm list --all`, strict source reads, full metadata, and explicitly
unbounded row and token controls. The public pm SDK certifies source status,
filter scope, pagination, projection, counts, and item identity before pm-csv
uses a row. pm-csv additionally rejects missing or contradictory omission,
read-output, and unreadable-item receipts tracked in pm-cli issue 1078. A
partial or unverifiable workspace therefore fails closed instead of exporting
missing rows, creating duplicate upserts, or reapplying an atomic import.

```bash
pm csv export --all-fields --excel --output for-excel.csv
pm csv-export export --columns title,priority
```

**Flags**

| Flag | Type | Default | Description |
|---|---|---|---|
| `--output <file>` | string | — | Write CSV to this file path instead of returning it |
| `--delimiter <char>` | string | `,` | Field delimiter, or alias `tab` / `comma` / `semicolon` / `pipe` |
| `--status <status>` | string | — | Filter: `open` \| `in_progress` \| `blocked` \| `closed` \| `canceled` \| `draft` |
| `--type <type>` | string | — | Filter by item type |
| `--columns <list>` | string | all | Comma-separated columns to export, in order (custom fields selectable when `--all-fields` is set) |
| `--all-fields` | boolean | false | Discover custom item fields registered in the workspace schema and append them as columns |
| `--discover-fields` | boolean | false | Alias for `--all-fields` |
| `--no-header` | boolean | false | Omit the CSV header row |
| `--crlf` | boolean | false | Use CRLF line endings (RFC-4180 / Excel) |
| `--excel` | boolean | false | Excel-friendly output: CRLF line endings **and** a UTF-8 BOM prefix |

**Export columns (fixed order):**
`id, title, type, status, priority, tags, deadline, body, parent, assignee, sprint, release, blocked_by, csv_source, created_at, updated_at, description, blockers, close_reason, completed_at`

#### Custom-field discovery (`--all-fields`)

By default only the built-in columns above are exported. `--all-fields` (alias
`--discover-fields`) discovers any **custom item fields** registered in the
workspace runtime schema and appends them as extra columns — the default column
set is otherwise unchanged, so the flag is strictly additive.

Discovery uses the pm SDK's `readSettingsWithMetadata` and
`resolveRuntimeFieldRegistry`, including configured schema files, array and
`definitions` file shapes, and legacy metadata aliases. The host's canonical
registry rules apply: custom columns sort by normalized key, names normalize to
lowercase, and file-backed definitions override inline definitions of the same
key. These replace the old insertion order, literal names and first-definition
precedence. Explicit `--columns` order remains unchanged. Invalid inline settings
follow the SDK defaults instead of partially salvaging their inline fields;
missing or malformed optional files follow the SDK's fallback rules. The SDK
initializes missing runtime schema files as it does for host commands; complete
schema files stay unchanged.
Both discovery APIs are available at the declared host floor.

---

## Programmatic importer: `csv-import`

The CLI spelling `pm csv-import import <file>` accepts every `csv import` flag.
Missing input and import failures exit nonzero. Programmatic callers can still
supply `options.file`.

Register the importer in your pm-cli config to automatically pull from a CSV file on every sync:

```jsonc
{
  "importers": [
    {
      "name": "csv-import",
      "config": {
        "file": "./data/items.csv",
        "delimiter": ","
      }
    }
  ]
}
```

**Config options**

| Key | Type | Required | Description |
|---|---|---|---|
| `file` | string | yes | Path to the CSV file to import |
| `delimiter` | string | no (default `,`) | CSV field delimiter (or alias `tab`/`comma`/`semicolon`/`pipe`) |
| `map` | string | no | Header remap, e.g. `Summary=title` |
| `auto-map` / `autoMap` | boolean | no (default `false`) | Auto-map common third-party headers when unambiguous |
| `key` | string | no | Dedup key column for idempotent re-import |
| `encoding` | string | no (default `utf-8`) | `utf-8` \| `utf16le` \| `latin1` |
| `source` | string | no | Provenance label recorded in `csv_source` |

---

## CSV Format

### Import format

The first row must be a header row. Column names are **case-insensitive**. Column order does not matter. Only `title` is required.

```csv
title,type,status,priority,tags,deadline,body,parent,assignee,sprint,release,blocked_by,description
"Add login page",Feature,open,2,"auth,ui",2026-05-30,"Landing page with email+password login",,alice,Sprint-12,v1.0,,Let people sign in
"Fix navbar bug",Issue,in_progress,1,"bug,ui",,"Navbar collapses on mobile Safari",,bob,Sprint-12,v1.0,,The menu cannot be opened
"Write API docs",Task,open,3,docs,,,,,Sprint-13,v1.1,Fix navbar bug,
```

### Column reference

| Column | Description | Notes |
|---|---|---|
| `title` | Item title | **Required** |
| `type` | Item type | Any string, e.g. `Feature`, `Issue`, `Task` |
| `status` | Item status | See status mapping below |
| `priority` | Numeric priority | Integer |
| `tags` | Comma-separated tags | Quote the field if tags contain commas |
| `deadline` | Deadline | ISO 8601, e.g. `2026-05-30` (legacy `due_date` header accepted) |
| `body` | Long text of the item | Supports multiline when quoted |
| `id` | Name of the row | Not stored. The relations of other rows can use it, see below |
| `parent` | Parent: an item id, or the `id` of a row | Maps to `pm create --parent` |
| `assignee` | Assignee | Maps to `pm create --assignee` |
| `sprint` | Sprint identifier | Maps to `pm create --sprint` |
| `release` | Release identifier | Maps to `pm create --release` |
| `blocked_by` | Blocked-by item id or reason, or the `id` of a row | Maps to `pm create --blocked-by` (legacy `blocked-by` header accepted) |
| `blockers` | All blockers: item ids or `id` cells of rows, separated by commas or spaces | Adds a `blocked_by` dependency for each one that the item does not have yet |
| `description` | Short description | Supports multiline when quoted. A cell with only `-` counts as empty. A file without a header row (`--skip-headers`) has no description, reason or day of completion; its order of columns is fixed |
| `close_reason` | Why the item ended | Read for `closed` and `canceled` rows, for finished statuses of your own, and for rows without a status whose item ended. Without it, an item that the import closes says that it was imported. pm 2026.12.25 and older do not store the reason of a new canceled item |
| `completed_at` | Day on which the work ended | A date like `2026-05-30` or an ISO time, read for closed items: a canceled item was not completed. A row with another text is refused before anything is written. The export names the day of closing for items that have no day of completion |

All columns except `title` are optional. Round-tripping (`export` then `import --key`) is lossless for these fields.

With an admitted plan, pm 2026.12.25 and older refuse to close an item that was canceled, before anything is written.
Update pm, reopen the item first, or import without a plan.

pm 2026.12.29 and older take the day of completion of a new item in a finished status of your own only in a second step.
An import without `--atomic` does that. With `--atomic`, the day is left out and the item is named. An admitted plan
leaves the day out with every version of pm.

### Hierarchy and blockers

A `parent`, `blocked_by` or `blockers` cell that holds the `id` of a row in the file means
that row. So an export keeps its hierarchy and its blockers in another tracker, where
every item gets a new id. For a CSV from another tool, map its key columns to the
corresponding pm fields. Use the actual file and headers from your export.

```text
pm csv import issues.csv --map "Issue key=id,Parent key=parent,Blocked by=blockers"
```

The order of the rows does not matter, and rows can name each other, for example a parent
that waits for its child: relations to rows further down are written when all rows are
imported. When two rows have one `id`, it means the first. Any other value means an item
of the tracker, or for `blocked_by` a reason in words.

A relation that cannot be written costs only itself: the item stays, and the receipt names
the relation and the reason in `relationsLeftOut`. Examples are a row that a filter left
out, a blocker that neither the file nor the tracker has, and a circle of parents.

`--atomic` does not link rows of the file and does not read `blockers`. Use
[`pm csv join`](#cross-table-reference-joins) for that.

An export writes the ids of all blockers into `blockers`. Other kinds of relations are
not exported.

### Status mapping

The importer accepts common status strings and maps them to pm-cli statuses:

| Input values | pm-cli status |
|---|---|
| `open`, `todo`, `new` | `open` |
| `in_progress`, `wip`, `in progress`, `doing` | `in_progress` |
| `blocked`, `on_hold`, `on hold` | `blocked` |
| `closed`, `done`, `complete`, `completed` | `closed` |
| `canceled`, `cancelled` | `canceled` |
| `draft` | `draft` |

A status of your own (`pm schema add-status shipped --role terminal`) keeps its name, also in `--status` and in
`csv validate`. Unrecognized values default to `open`.

### Export format

Exports use the same CSV format and can be re-imported. An extra read-only
`csv_source` column surfaces the import-provenance label (see `--source`); it is
ignored on import.

```csv
id,title,type,status,priority,tags,deadline,body,parent,assignee,sprint,release,blocked_by,csv_source,created_at,updated_at,description,blockers,close_reason,completed_at
pm-abc123,Add login page,Feature,open,2,"auth,ui",2026-05-30,Landing page,,alice,Sprint-12,v1.0,,jira-export,2026-05-01T10:00:00Z,2026-05-09T12:00:00Z,Let people sign in,,,
```

---

## Idempotent re-import (`--key`)

`--key <field>` makes re-imports update existing items instead of creating
duplicates. The first import tags each created item with an internal
`csv-key:<value>` provenance tag; a later import keyed on the same column finds
and updates the matching item. Key matching is case-insensitive (pm folds tag
case on storage). The internal `csv-key:` and `csv-source:` tags are stripped
from exports so round-trips stay clean.

**Items of your own tracker** are found by the id that an export gives them. Export the
items, edit the table and bring it back:

```bash
pm csv export --output items.csv
pm csv import items.csv --key id
```

The `created_at` of a row has to be exactly the one of the item, because a table of
another tracker can have the same id by chance. Such a row becomes a new item, and the
import says so. If the spreadsheet renamed the column, add `--map 'Created=created_at'`. Without
`--key` every row becomes a new item; the import says so when the file is an export of
the same tracker. The rules of keyed updates hold here too: an empty cell leaves a value
alone, a value in a cell replaces the one in the tracker, also if that was changed since
the export, and `tags` and `blocked_by` only add. To be told about conflicting changes
instead, use [`pm csv checkout` and `pm csv apply`](#conflict-aware-spreadsheet-round-trips).

## Provenance & the `csv_source` schema field (`--source`)

The extension registers an optional `csv_source` schema item field (via the
`schema` capability). When you import with `--source <label>`, the label is
recorded on each created/updated item and is surfaced back in the `csv_source`
export column. Note: as of pm 2026.5.31 the CLI does not expose a scalar setter
for extension-registered fields, so the value is persisted as an internal
`csv-source:<label>` tag (stripped from the normal `tags` export column). On
hosts whose SDK lacks `registerItemFields`, schema registration degrades to a
no-op without breaking any other behavior.

---

## CSV parsing rules

- Fields containing the delimiter, double-quotes, or newlines must be wrapped in double-quotes.
- Embedded double-quotes inside a quoted field are escaped by doubling them: `""`.
- Multiline field values (newlines inside quotes) are fully supported.
- Both `\n` (LF) and `\r\n` (CRLF) line endings are accepted on import.

---

## Building

In a source checkout, run `npm ci` and then `npm run build` to generate `dist/`.
The extension's host floor is in `package.json` and `manifest.json`. The exact
pm CLI/SDK, pm-ops and pm-changelog development pins are in `package.json` and
`package-lock.json`.

`npm run accept:packed` packs the real artifact and exercises strict CSV import
plus complete CSV export in fresh npm/npx and Bun/bunx projects on the pinned
development host, and in npm/npx on the declared minimum host. It is mandatory
inside `npm run release:check`.

Every scenario seeds custom string, number, boolean, ISO date string, list and
empty-string values through its installed host SDK. Automatic `--all-fields`
discovery and explicit custom-column selection must export each value exactly,
including quoted multiline text, zero, false and empty lists. The packed
package's CSV parser then decodes the export for SDK import into a fresh
non-git tracker; SDK reads compare every custom value with the source tracker.
This SDK adapter roundtrip does not certify custom-column support in the legacy
`pm csv import` command, whose supported columns are listed above.

TypeScript targets ES2022 with NodeNext module resolution and strict mode. The runtime dependency is `@toon-format/toon`.

## License

MIT

## Release Automation

CI runs type checking, build, production dependency audit, package packing, Bun install verification, and pm-changelog validation. The daily release workflow publishes only when commits exist after the latest release tag and uses pm-changelog to generate CHANGELOG.md and GitHub release notes.

## Multi-agent merge safety

This repo tracks its project management in `.agents/pm/` and ships a committed `.gitattributes`
that maps those tracker artifacts to pm-cli's field-aware Git merge drivers, so concurrent-branch
tracker edits merge cleanly instead of hard-conflicting. The driver **definitions** live in
per-clone Git config; `npm install` / `npm ci` wires them automatically via the `prepare` script, `scripts/prepare-merge-driver.ts`: a launcher delegating to the installed pm-ops public installer entry. Tests verify the installer behavior rather than comparing version-specific template bytes. It runs pm-ops's installer, which calls `pm merge install` when the `pm` CLI is on `PATH` and skips with a notice when it is not. A production install of a clone (`npm ci --omit=dev`) has no `pm-ops`, so the launcher skips with one notice, while a stale or broken `pm-ops` fails the install. Registry installs of this package never run `prepare`. Being Node-based, it behaves identically on POSIX shells and Windows `cmd.exe`. To (re)run manually: `npm run merge:install`.

After merging a branch that touched `.agents/pm/`, reconcile any residual history-hash drift with
**`pm merge reconcile`**: preview with `pm merge reconcile --dry-run`, apply with
`pm merge reconcile --message "post-merge reconcile"`, then confirm with `pm validate`, which scans the
whole tracker and flags remaining history drift across **every** affected item (`pm merge reconcile`
itself lists each affected stream in its output; `pm history --verify <id>` spot-checks one item). The field-aware driver already unions every author's
content, so `reconcile` only re-greens the hash chain (no data loss) — see the authoritative
[pm-cli merge-safety guide](https://github.com/unbraind/pm-cli/blob/main/docs/MERGE_SAFETY.md). The
older blunt `pm history-repair --all` remains available as a lower-level primitive.

## Conflict-aware spreadsheet round trips

Use `pm csv checkout --output planning.csv` to export an editable table with
explicit item/revision/field digests and a baseline JSON file. Edit scalar cells,
then run `pm csv apply planning.csv --dry-run --json` followed by
`pm csv apply planning.csv --json`. Apply compares baseline, spreadsheet and
current tracker values, refuses conflicting changes before application, and
preserves changes to unedited fields. Identical retries write no item/history
records, including for terminal keyed items.

See the [protocol and CLI/typed SDK example](https://github.com/unbraind/pm-csv/blob/main/docs/spreadsheet-roundtrip.md) for
editable fields, read-only status, bounded refusals, concurrency and recovery
boundaries. This edit-session protocol reuses the existing SDK coordinator and
CSV compensation; legacy keyed import remains a separate command.

Native item mutations use the SDK's persistence fence, which refuses a lost lock
generation with `lock_lost` or a changed document with `stale_revision`. Checkout
and compensation snapshots verify their SDK lease before returning. Raw
representation restoration and its append-only completion receipt share one
`acquireLockLease().fence()` boundary.
[pm-cli issue 1549](https://github.com/unbraind/pm-cli/issues/1549) is fixed in the
SDK. Separate-process takeover and post-callback delay regressions cover these
boundaries; elapsed-time safety margins are no longer used.

## Without git

CSV import, export, validation, lineage bundles, checkout and three-way application work in a plain
tracker initialized with `pm init`. None requires a Git repository. GitHub sync
and Git-derived changelog provenance are separate host/tooling features.

## Cell lineage and rejected-row bundles

Use `pm csv bundle input.csv --columns title,priority --output import-bundle`
to import with a portable cell manifest and a minimal correction/retry CSV.
Only explicitly permitted fields leave the source. Correct the rejected file
and import it into a fresh bundle: successful rows are excluded, and stable
keys make unchanged retries idempotent. The compact TOON/JSON receipt reports
counts; artifacts include SHA-256 checksums. See the [protocol and worked
example](https://github.com/unbraind/pm-csv/blob/main/docs/row-lineage.md) for the typed SDK, mapping revisions, refusals,
privacy policy and recovery behavior.

## Cross-table reference joins

Resolve explicit external-key parent and dependency columns across selected tables
in one preview, then apply the reviewed source digests through SDK transactions.

Use your own join input JSON and review the saved plan before applying it.

```text
pm csv join preview joins.json --output reviewed.json --json
pm csv join apply reviewed.json --json
```

Duplicate or unresolved keys include cell coordinates and block import. See the
[three-table example, typed SDK API, bounds and recovery contract](https://github.com/unbraind/pm-csv/blob/main/docs/join-plans.md).
These create-only plans work without git. Retain the reviewed artifact for crash
recovery. Ordinary failures compensate unchanged owned creates and retain native
delete history; interrupted cleanup revalidates every target before continuing.
After compensation, preview fresh identities. Configured type/field lookups never
accept inherited object properties, while prototype-looking external keys remain
literal data. Foreign records and peer edits are preserved.

Saved join and checkout IDs must use distinct canonical native spellings under
the reviewed SDK prefix. All IDs validate before target leases or writes;
`abcd` and `review-abcd` cannot identify two rows with prefix `review`, even in
a correctly rehashed artifact. Preview a fresh plan after `csv_join_invalid`.

Join journal identity covers the full reviewed plan, independent of current
foreign-row eligibility. Retry resumes pending compensation under its recorded
key and step list before new work. Historical subset journals remain recoverable;
convergent spreadsheet values cannot bypass their cleanup. Atomic CSV retry with
changed filters or mappings refuses when it would shrink or change an existing
journal's row domain: resume using the original options to finish recovery first.

Join planning captures one settings/schema snapshot. Create type and status
defaults are resolved from that snapshot before writes; every mutation batch
rechecks its digest inside SDK writer coordination. A settings change between
rows returns `csv_join_settings_changed` and compensates unchanged owned creates.
Recovery uses one separately guarded current-policy snapshot for cleanup. Peer
edits or further policy changes can require journal reconciliation. Inputs and
the tracker root are captured before asynchronous SDK reads, so caller edits or
working-directory changes cannot redirect an in-flight plan.

CSV mutations use explicit source-owned scope: missing or empty create parents
are unset through the SDK, so session focus cannot add links. Empty supported
scope cells preserve legacy keyed-import state; spreadsheet patches preserve
unselected fields. Join replay refuses unreviewed stored scope. Public join
failures consistently use `JoinRefusal`, with lower-level `sourceCode` and remedy
retained. See [scope and refusal contracts](https://github.com/unbraind/pm-csv/blob/main/docs/join-plans.md#explicit-scope-and-refusal-boundaries).
