import { withWorkspaceExtensions } from "./extension-scope.ts";
import type { CommandDefinition, ExtensionApi, ExtensionModule } from "@unbrained/pm-cli/sdk/authoring";
import * as nativeSdk from "@unbrained/pm-cli/sdk";
import { readFileSync, statSync, writeFileSync, createReadStream, mkdirSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { SpawnSyncReturns } from "node:child_process";
import { createHash } from "node:crypto";
import { certifyCompleteListResult, inspectCompleteListResult, listAllComplete, readSettingsWithMetadata, readWorkspaceTransaction, resolveRuntimeFieldRegistry, create as createNativeCsv, update as updateNativeCsv, resolveRuntimeStatusRegistry, isTerminalStatus, type WorkspaceTransactionJournal } from "@unbrained/pm-cli/sdk";
import { captureSettings, inSettingsTransaction, endOf, normalizePinnedStatus, pinCreateDefaults, readPinnedSettings as readSettings, rethrowSettingsChange, settingsDigest, useSettings, verifySettings, withStatuses, withSettings, withSettingsFence } from "./settings-snapshot.ts";
import type { SettingsSnapshot } from "./settings-snapshot.ts";

import { importLineage, writeLineageBundle, LineageRefusal } from "./lineage.ts";
import type { LineageField } from "./lineage.ts";

import { applyEditSession, exportEditSession, EditRefusal } from "./roundtrip.ts";
import { buildMutationIntent, mutationScopeArguments, matchesMutationScope } from "./mutation-intent.ts";
import { registerJoinCommands } from "./join-plans.ts";
import { closingArguments, completionDayOf, isCompletionDay } from "./closing.ts";
import { decodeText, EncodingError, textDecoder } from "./text-encoding.ts";
import { blockerNames, blockersOf, chooseLinks, FileLinks, refusalReason, type OpenLink } from "./file-links.ts";
import { registerTableSchemaCommands } from "./table-schema.ts";
import { admitCSV, AdmissionRefusal, admissionPreviewFailure, admissionSettingsChanged, withAdmissionTargetChecks, assertCSVAdmission, findAdmissionFailure, normalizeAdmissionFilter, parseAdmissionOptions, readAdmittedSource, registerAdmissionCommand, requireAdmissionCapability } from "./admission.ts";
import type { AdmissionOptions, AdmissionTargetChecks } from "./admission.ts";

import { captureUpdateCompensation, compensateUpdate, inspectUpdate, readUpdateDocument, UPDATE_COMPENSATION_VERSION } from "./atomic-update.ts";

import type {
  WorkspaceTransactionStep,
  WorkspaceTransactionCommitResult,
  WorkspaceTransactionStepInspection,
  WorkspaceTransactionJsonValue,
  CommitWorkspaceTransactionOptions,
  PmSettings,
  BulkItemMutation,
  ItemStatus as NativeItemStatus,
} from "@unbrained/pm-cli/sdk";
import { callPm, invocationAuthor, withRunningClient, type PmCall } from "./pm-call.ts";
import { spawnPm } from "./running-pm.ts";


// ---------------------------------------------------------------------------
// Error contract
// ---------------------------------------------------------------------------

// pm's extension command runtime only treats a thrown error as a cleanly
// handled non-zero exit when the error carries a numeric `exitCode` property
// (see @unbrained/pm-cli runCommandHandler). A plain `Error` makes the runtime
// fall through to its "unhandled" path, which RE-INVOKES the command handler a
// second time and exits with a generic code. We mirror the SDK's EXIT_CODE
// contract here rather than importing it: standalone-installed extensions load
// only their own `dist/`, so `@unbrained/pm-cli` is not resolvable at runtime.
const EXIT_CODE = {
  GENERIC_FAILURE: 1,
  USAGE: 2,
  NOT_FOUND: 3,
} as const;

/**
 * Error carrying a semantic process exit code, thrown by every failure path
 * the command runtime must turn into a clean nonzero exit (including the
 * complete-list refusals). Exported so regression tests can assert the
 * typed failure instead of matching on message text alone.
 */
export class CommandError extends Error {
  /** Numeric exit code the runtime propagates to the shell. */
  exitCode: number;
  /** Optional stable category for snapshot-sensitive mutation refusals. */
  code?: string;
  constructor(message: string, exitCode: number = EXIT_CODE.GENERIC_FAILURE, code?: string) {
    super(message);
    this.name = "CommandError";
    this.exitCode = exitCode;
    if (code) this.code = code;
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ItemStatus = NativeItemStatus;

interface PmItem {
  id: string;
  title: string;
  body?: string;
  status: ItemStatus;
  priority?: number;
  type?: string;
  tags?: string[];
  created_at?: string;
  updated_at?: string;
  deadline?: string;
  parent?: string;
  assignee?: string;
  sprint?: string;
  release?: string;
  blocked_by?: string;
  description?: string;
  close_reason?: string;
  completed_at?: string;
  closed_at?: string;
  dependencies?: Array<{ id?: string; kind: string }>;
  /** Derived on export from the csv-source: provenance tag (not a stored field). */
  csv_source?: string;
  /** Derived on export from the dependencies: the ids of all blockers. */
  blockers?: string;
}

// Columns accepted on import (order independent — driven by header row).
// The relational/planning fields (parent, assignee, sprint, release,
// blocked_by) all map to real `pm create`/`pm update` flags verified against
// the installed CLI (--parent, --assignee, --sprint, --release, --blocked-by).
const IMPORT_COLUMNS = [
  "title",
  "type",
  "status",
  "priority",
  "tags",
  "deadline",
  "body",
  "parent",
  "assignee",
  "sprint",
  "release",
  "blocked_by",
  "description",
  "close_reason",
  "completed_at",
] as const;

/** What `--map` can point to. `id` names a row for the relations of other rows, `blockers` holds any number of names, and with `id` the time in `created_at` says which item a row is. */
const MAP_TARGETS = [...IMPORT_COLUMNS, "id", "blockers", "created_at"] as const;

/** The order of columns in a file without a header row. It is fixed, because such files have nothing else to go by. */
const POSITIONAL_COLUMNS = IMPORT_COLUMNS.filter((column) => !["description", "close_reason", "completed_at"].includes(column));

// Columns written on export (fixed order)
const EXPORT_COLUMNS: Array<keyof PmItem> = [
  "id",
  "title",
  "type",
  "status",
  "priority",
  "tags",
  "deadline",
  "body",
  "parent",
  "assignee",
  "sprint",
  "release",
  "blocked_by",
  "csv_source",
  "created_at",
  "updated_at",
  "description",
  "blockers",
  "close_reason",
  "completed_at",
];

/** Recognized status values for the `csv validate` report. */
const KNOWN_STATUSES: ReadonlySet<string> = new Set<string>([
  "open", "todo", "new",
  "in_progress", "wip", "in progress", "doing",
  "blocked", "on_hold", "on hold",
  "closed", "done", "complete", "completed",
  "canceled", "cancelled",
  "draft",
]);

/** Supported file encodings for `--encoding` on import. */
const SUPPORTED_ENCODINGS = ["utf-8", "utf8", "utf16le", "latin1"] as const;
type SupportedEncoding = (typeof SUPPORTED_ENCODINGS)[number];

// ---------------------------------------------------------------------------
// CSV parser — no external dependencies
// ---------------------------------------------------------------------------

/**
 * Parse a full CSV string into rows of string arrays.
 * Handles:
 *  - Quoted fields (double-quotes), including embedded newlines inside quotes
 *  - Escaped quotes ("" inside a quoted field → single ")
 *  - Custom delimiter
 *  - CRLF and LF line endings
 *  - Explicit quoted empty records at EOF, without inventing a row after a final newline
 */
function parseCSV(text: string, delimiter: string = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let recordStarted = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    recordStarted = true;

    if (inQuotes) {
      if (ch === '"') {
        // Peek ahead: "" means escaped quote
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        // Closing quote
        inQuotes = false;
        i++;
        continue;
      }
      // Any other character (including newlines) inside quotes
      field += ch;
      i++;
      continue;
    }

    // Not in quotes
    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }

    if (ch === delimiter) {
      row.push(field);
      field = "";
      i++;
      continue;
    }

    if (ch === "\r" && text[i + 1] === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
      recordStarted = false;
      i += 2;
      continue;
    }

    if (ch === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
      recordStarted = false;
      i++;
      continue;
    }

    field += ch;
    i++;
  }

  // An explicit quoted empty field starts a record even though its value is empty.
  if (recordStarted) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/**
 * Strip a leading UTF-8 BOM (U+FEFF) if present. Files exported by Excel and
 * many Windows tools start with a BOM; without removing it the first header
 * name silently becomes "﻿title" and the required-column check fails.
 */
function stripBOM(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Serialize a single field value for CSV output.
 * Wraps in double-quotes when the value contains the delimiter, quotes, or newlines.
 */
function serializeField(value: string, delimiter: string): string {
  const needsQuoting =
    value.includes(delimiter) ||
    value.includes('"') ||
    value.includes("\n") ||
    value.includes("\r");

  if (!needsQuoting) return value;

  // Escape embedded double-quotes by doubling them
  return `"${value.replace(/"/g, '""')}"`;
}

interface SerializeOptions {
  delimiter: string;
  /** Line terminator. RFC-4180 mandates CRLF; we default to LF for unix-friendliness. */
  eol?: "\n" | "\r\n";
}

/**
 * Serialize a full array of rows into a CSV string.
 */
function serializeCSV(
  rows: string[][],
  delimiterOrOpts: string | SerializeOptions,
): string {
  const opts: SerializeOptions =
    typeof delimiterOrOpts === "string"
      ? { delimiter: delimiterOrOpts }
      : delimiterOrOpts;
  const eol = opts.eol ?? "\n";
  return rows
    .map((row) => row.map((f) => serializeField(f, opts.delimiter)).join(opts.delimiter))
    .join(eol);
}

// ---------------------------------------------------------------------------
// Streaming CSV parser — for large files that should not be held in memory.
// Same RFC-4180 state machine as parseCSV, but fed incrementally so quoted
// fields spanning chunk boundaries are handled correctly.
// ---------------------------------------------------------------------------

/**
 * Incremental CSV state machine. Feed text via {@link push} and call
 * {@link end} when the input is exhausted. Each complete row is emitted to the
 * `onRow` callback exactly as in {@link parseCSV}.
 */
export interface CSVParserLimits {
  maxFieldCodeUnits: number;
  maxRecordCodeUnits: number;
  maxColumns: number;
}

class StreamingCSVParser {
  private delimiter: string;
  private onRow: (row: string[]) => void;
  private field = "";
  private row: string[] = [];
  private inQuotes = false;
  private recordStarted = false;
  private pendingBoundaryChar = "";
  private limits?: CSVParserLimits;
  private recordCodeUnits = 0;

  constructor(delimiter: string, onRow: (row: string[]) => void, limits?: CSVParserLimits) {
    this.delimiter = delimiter;
    this.onRow = onRow;
    this.limits = limits;
  }

  /** Bound allocations before appending even an unterminated adversarial field. */
  private appendField(value: string): void {
    if (this.limits && (this.field.length + value.length > this.limits.maxFieldCodeUnits ||
        this.recordCodeUnits + value.length > this.limits.maxRecordCodeUnits)) throw new RangeError("csv_record_limit");
    this.field += value;
    this.recordCodeUnits += value.length;
  }

  /** Bound empty fields too, so delimiter-only input cannot grow an unbounded array. */
  private finishField(): void {
    if (this.limits && this.row.length >= this.limits.maxColumns) throw new RangeError("csv_column_limit");
    this.row.push(this.field);
    this.field = "";
  }

  push(text: string): void {
    text = this.pendingBoundaryChar + text;
    this.pendingBoundaryChar = "";
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      this.recordStarted = true;
      if (this.inQuotes) {
        if (ch === '"') {
          if (i + 1 === text.length) {
            this.pendingBoundaryChar = ch;
            return;
          }
          if (text[i + 1] === '"') {
            this.appendField('"');
            i += 2;
            continue;
          }
          this.inQuotes = false;
          i++;
          continue;
        }
        this.appendField(ch);
        i++;
        continue;
      }
      if (ch === '"') {
        this.inQuotes = true;
        i++;
        continue;
      }
      if (ch === this.delimiter) {
        this.finishField();
        i++;
        continue;
      }
      if (ch === "\r" && text[i + 1] === "\n") {
        this.finishField();
        this.onRow(this.row);
        this.row = [];
        this.recordCodeUnits = 0;
        this.recordStarted = false;
        i += 2;
        continue;
      }
      if (ch === "\r" && i + 1 === text.length) {
        this.pendingBoundaryChar = ch;
        return;
      }
      if (ch === "\n") {
        this.finishField();
        this.onRow(this.row);
        this.row = [];
        this.recordCodeUnits = 0;
        this.recordStarted = false;
        i++;
        continue;
      }
      this.appendField(ch);
      i++;
    }
  }

  end(): void {
    if (this.pendingBoundaryChar === '"' && this.inQuotes) {
      this.inQuotes = false;
    } else if (this.pendingBoundaryChar !== "") {
      this.appendField(this.pendingBoundaryChar);
    }
    this.pendingBoundaryChar = "";
    if (this.limits && this.inQuotes) throw new SyntaxError("csv_unterminated_quote");
    if (this.recordStarted) {
      this.finishField();
      this.onRow(this.row);
      this.field = "";
      this.row = [];
      this.recordStarted = false;
      this.recordCodeUnits = 0;
    }
  }
}

/**
 * Stream a CSV file from disk, emitting each parsed row to `onRow`. Uses a
 * readable stream so the file is never fully loaded into memory. The BOM is
 * stripped from the first chunk. If `onRow` throws, the stream is destroyed and
 * the returned promise rejects with that error. A regular file is decoded once
 * before the first row is emitted, so a wrong encoding further down does not
 * leave a part of the import behind; a pipe can be read only once.
 */
function streamCSVFile(
  filePath: string,
  delimiter: string,
  encoding: SupportedEncoding,
  onRow: (row: string[]) => unknown,
): Promise<void> {
  return (async () => {
    if (statSync(filePath).isFile()) {
      const check = textDecoder(encoding);
      for await (const chunk of createReadStream(filePath)) check(chunk as Buffer);
      check();
    }
    const decode = textDecoder(encoding);
    const stream = createReadStream(filePath);
    const rows: string[][] = [];
    const parser = new StreamingCSVParser(delimiter, (row) => rows.push(row));
    /** Work through the rows that are complete, one after the other. */
    const drain = async (): Promise<void> => { for (const row of rows.splice(0)) await onRow(row); };
    let firstChunk = true;
    try {
      for await (const chunk of stream) {
        // Without an encoding the stream yields buffers, although its iterator type is wider.
        const text = decode(chunk as Buffer);
        parser.push(firstChunk ? stripBOM(text) : text);
        firstChunk &&= text === "";
        await drain();
      }
      parser.push(decode());
      parser.end();
      await drain();
    } catch (error: unknown) {
      stream.destroy();
      throw error;
    }
  })();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Read a boolean option honoring both the kebab-case long flag and the
 * camelCase key the runtime normalizes it to (e.g. `--dry-run` -> `dryRun`).
 * Without this, `ctx.options["dry-run"]` is silently `undefined`.
 */
function readBoolOption(options: Record<string, unknown>, ...keys: string[]): boolean {
  for (const key of keys) {
    if (Object.hasOwn(options, key) && options[key] !== undefined) return Boolean(options[key]);
  }
  return false;
}

/**
 * Whether the CSV header row should be omitted. The host parses `--no-header`
 * as the negation of the registered positive `--header` flag (setting
 * `header=false`); the literal `no-header`/`noHeader` keys are accepted as a
 * fallback for the exporter-capability path. Precedence: an explicit
 * `header=false` (i.e. `--no-header`) always wins. Shared by the `csv export`
 * command and the `csv-export` exporter so the two paths can't drift.
 */
function readNoHeaderOption(options: Record<string, unknown>): boolean {
  return options["header"] === false || readBoolOption(options, "no-header", "noHeader");
}

/**
 * Resolve a user-supplied delimiter, accepting friendly aliases so TSV is easy:
 *   --delimiter tab   --delimiter "\t"   --delimiter ";"
 * A literal backslash-t is interpreted as a tab.
 */
function resolveDelimiter(raw: string | undefined): string {
  if (raw === undefined || raw === "") return ",";
  const lower = raw.toLowerCase();
  if (lower === "tab" || lower === "\\t" || lower === "tsv") return "\t";
  if (lower === "comma") return ",";
  if (lower === "semicolon") return ";";
  if (lower === "pipe") return "|";
  return raw;
}

/**
 * Provenance tag prefix used for idempotent upsert. When the importer is told
 * to key on a column, the created item is tagged `csv-key:<value>` so a later
 * re-import can find and update the same item instead of duplicating it.
 */
const KEY_TAG_PREFIX = "csv-key:";
// Provenance tag prefix written when `--source <label>` is given. The CLI's
// registerItemFields registers the `csv_source` schema field but (as of
// pm 2026.5.31) does not expose a `pm create --csv_source` setter, so we
// persist the label as a queryable tag. Stripped from exports like csv-key.
const SOURCE_TAG_PREFIX = "csv-source:";
// Ownership tag prefix stamped by the `--atomic` import path. Every item
// created/updated inside one atomic transaction is tagged with BOTH:
//   - a batch-level marker `csv-tx:<transactionId>` (useful for scanning), and
//   - a per-row marker `csv-txrow:<transactionId>#<rowIndex>` (source of truth).
// The per-row marker makes resume/compensation per-row-precise, so a CSV with
// duplicate titles or duplicate keys cannot trick inspect() into skipping the
// wrong row or compensating the wrong item. Like the other csv- prefixes both
// are stripped from exports and never surface in the user-facing tags column.
// pm lower-cases tags on storage; transactionId is `csv-import-<hex>` (already
// lower-case) and rowIndex is numeric, so the marker round-trips unchanged.
const TX_TAG_PREFIX = "csv-tx:";
const TX_ROW_TAG_PREFIX = "csv-txrow:";
const TX_ROW_TAG_SEPARATOR = "#";
/** Read-buffer cap for `pm` output, in bytes. 256 MiB by default, because the complete
 * list of a tracker with 3,700 items has 39 MiB; override with the
 * `PM_LIST_MAX_BUFFER` env var. The cap reserves no memory. Resolved per call so the override takes effect
 * without an import-order dependency. Invalid or non-positive values fall back to
 * the default rather than silently disabling the guard. */
function pmListMaxBuffer(): number {
  // Number(), not parseInt(): parseInt("16MiB") silently yields 16, which would
  // impose a 16-BYTE cap and break every ordinary read while appearing to honor
  // the documented invalid-value fallback. Number() rejects the whole string.
  const raw = Number(process.env.PM_LIST_MAX_BUFFER);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : 256 * 1024 * 1024;
}

/**
 * Describe why a `spawnSync` result has `status: null`, wording the message for
 * the REAL cause so the operator is sent down the right path.
 *
 * Node reports `status: null` whenever the child was terminated before it could
 * produce a usable exit code, and three distinct causes produce it (verified
 * against `SpawnSyncReturns` in `@types/node` and confirmed empirically):
 *
 *  - A captured-output overrun. Node sets `result.error` with `code ===
 *    "ENOBUFS"` and terminates the child with the kill signal. The captured
 *    output is truncated and unusable, and the fix IS to
 *    raise `PM_LIST_MAX_BUFFER`. Filters apply after the read and do not help.
 *  - A spawn or system error (the binary could not be launched, a timeout,
 *    …). `result.error` is set with a code OTHER than `ENOBUFS`. This is NOT a
 *    buffer problem, and telling the operator to raise `PM_LIST_MAX_BUFFER`
 *    sends them down the wrong path.
 *  - An external signal termination (an OOM reaper, a manual kill, …).
 *    `result.error` is unset and `result.signal` carries the signal. Also NOT a
 *    buffer problem — note the kill signal from a buffer overrun (`SIGTERM`) is
 *    the SAME signal an external `SIGTERM` produces, so the signal alone cannot
 *    tell the two apart; only `error.code === "ENOBUFS"` can.
 *
 * Exposed so the write paths ({@link upsertCreate}) can reuse the same wording
 * when they recover an id from an overrun receipt before throwing, and so the
 * three causes can be regression-tested directly with synthetic results.
 */
export function describePmNullStatus(result: SpawnSyncReturns<string>, label: string): string {
  const err = result.error as NodeJS.ErrnoException | undefined;
  const code = err?.code;
  if (err !== undefined && code === "ENOBUFS") {
    return `pm ${label} overran its ${pmListMaxBuffer()}-byte stdout buffer (Node reported error code ENOBUFS${result.signal ? ` and terminated the child with ${result.signal}` : ""}); the captured output is truncated and unusable — raise the PM_LIST_MAX_BUFFER env var. --status and --type do not help: they filter after the read`;
  }
  if (err !== undefined) {
    return `pm ${label} could not run to completion: ${err.message}${code !== undefined ? ` (code ${code})` : ""}; this is a spawn or system error, NOT a stdout buffer overrun, so raising the PM_LIST_MAX_BUFFER env var will not help`;
  }
  return `pm ${label} was terminated by signal ${result.signal ?? "<unknown>"} before producing a usable exit code; this is NOT a stdout buffer overrun (no ENOBUFS error was reported), so raising the PM_LIST_MAX_BUFFER env var will not help — investigate what sent the signal`;
}

/**
 * Turn a `status: null` pm subprocess result into a hard, named error instead of
 * the wrong answer `spawnSync` otherwise leaves behind.
 *
 * When a child is terminated before exiting, `spawnSync` reports `status: null`
 * and a guard that only branches on `status !== 0` then reads `null !== 0` as
 * truthy and routes the result onto its failure branch — "the item does not
 * exist", "nothing was applied yet", or a generic "pm failed" — so a too-large
 * project (or a killed child) is silently mis-imported instead of reported.
 * This collapses that case into one explicit error, worded for the real cause by
 * {@link describePmNullStatus}, at every call site that captures pm output and
 * must not degrade.
 *
 * The best-effort rollback sites in {@link compensateCreate} intentionally do
 * NOT call this on their own subprocesses: compensation is contractually
 * tolerant of a failed subprocess, and a named throw there would abort a sweep
 * that exists to leave the tracker consistent despite partial failure.
 */
function assertPmOutputFit(result: SpawnSyncReturns<string>, label: string): void {
  if (result.status !== null) return;
  throw new CommandError(
    `${describePmNullStatus(result, label)}. The result is unusable, so it must never be treated as an empty or absent value.`,
  );
}

/**
 * Why a pm call that writes failed: how it ended without an exit status, else
 * what pm wrote about it, or at least which command it was. Not for a list,
 * whose output can be the whole tracker.
 */
function failureReason(result: SpawnSyncReturns<string>, command: string): string {
  if (result.status === null) return describePmNullStatus(result, command);
  return result.stderr.trim() || result.stdout.trim() || `pm ${command} failed`;
}

/** Canonical argv shared by every whole-tracker subprocess. */
const COMPLETE_LIST_ARGS = [
  "list",
  "--all",
  "--json",
  "--include-body",
  "--strict-read",
  "--no-truncate",
  "--output-budget",
  "unbounded",
  "--output-limit",
  "unbounded",
  "--output-include",
  "full",
] as const;

/** Build one canonical complete-list request for a tracker root. */
function completeListArgs(pmRoot: string): string[] {
  return ["--pm-path", pmRoot, ...COMPLETE_LIST_ARGS];
}

/** Narrow an unknown JSON value to a non-array record. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.assign(Object.create(null) as Record<string, unknown>, value)
    : undefined;
}

/** Render a receipt value while preserving a missing field as evidence. */
function describeReceiptValue(value: unknown): string {
  return value === undefined ? "<missing>" : JSON.stringify(value);
}

/** Collect the pm 2026.8.21 receipt gaps not yet rejected by the public SDK. */
function supplementalCompleteListFindings(record: Record<string, unknown>): string[] {
  const findings: string[] = [];
  const completeness = asRecord(record.completeness);
  for (const field of ["unreadable_item_count", "unreadable_directory_count"] as const) {
    const value = completeness?.[field];
    if (!Number.isSafeInteger(value) || value !== 0) {
      findings.push(`completeness.${field}=${describeReceiptValue(value)}`);
    }
  }

  const omission = asRecord(record.omission_receipt);
  if (omission === undefined) {
    findings.push("omission_receipt=<missing>");
  } else {
    if (omission.has_omissions !== false) {
      findings.push(`omission_receipt.has_omissions=${describeReceiptValue(omission.has_omissions)}`);
    }
    if (!Number.isSafeInteger(omission.omitted_field_group_count) || omission.omitted_field_group_count !== 0) {
      findings.push(`omission_receipt.omitted_field_group_count=${describeReceiptValue(omission.omitted_field_group_count)}`);
    }
    if (!Array.isArray(omission.omitted_field_groups) || omission.omitted_field_groups.length !== 0) {
      findings.push(`omission_receipt.omitted_field_groups=${describeReceiptValue(omission.omitted_field_groups)}`);
    }
  }

  const readOutput = asRecord(record.read_output);
  if (readOutput === undefined) {
    findings.push("read_output=<missing>");
  } else {
    for (const [field, expected] of [
      ["contract_version", 1],
      ["command", "list"],
      ["within_budget", true],
      ["strings_compacted", false],
      ["rows_compacted", false],
      ["result_omitted", false],
    ] as const) {
      if (readOutput[field] !== expected) {
        findings.push(`read_output.${field}=${describeReceiptValue(readOutput[field])}`);
      }
    }
    const dimensions = readOutput.requested_dimensions;
    if (!Array.isArray(dimensions)) {
      findings.push("read_output.requested_dimensions=<missing>");
    } else {
      for (const dimension of ["include", "amount", "cost"] as const) {
        if (!dimensions.includes(dimension)) {
          findings.push(`read_output.requested_dimensions missing ${dimension}`);
        }
      }
    }
  }

  if (record.output_budget_truncation !== undefined) findings.push("output_budget_truncation=<present>");
  if (record.output_budget_exceeded !== undefined) findings.push("output_budget_exceeded=<present>");
  return findings;
}

/**
 * Refuse an incomplete canonical `pm list --all` envelope instead of consuming it.
 *
 * Reading `.items` without consulting the envelope's completeness receipt is
 * how this package once shipped a 10-row CSV export from a 682-item workspace
 * (pm 2026.8.14 defaulted the deprecated list-all alias to a truncated answer;
 * verified on this
 * host), saw none of the applied rows on an atomic-import resume scan, and
 * missed upsert keys - each reporting success. Any one of four independent
 * signals means the rows in `items` are NOT the whole workspace, so this
 * throws (never returns a partial list, never logs and continues) naming the
 * signal that tripped plus the `count`/`total` figures:
 *
 * - `truncated === true` - the row list was cut short (output budget, limit);
 * - `has_more === true` - rows exist past the returned cursor boundary;
 * - `completeness.status !== "complete"` - items/directories were unreadable
 *   ("partial") or the corpus was never scanned ("unchecked"); a missing
 *   receipt also trips this, because an unverifiable answer is not complete;
 * - `omission_receipt.has_omissions === true` - field groups were dropped from
 *   the projection, so rows are present but degraded.
 *
 * Thrown errors are {@link CommandError} so the command runtime turns them
 * into a clean nonzero exit. Paging is deliberately NOT attempted: every
 * consumer here (CSV export, resume scan, key index) needs the WHOLE
 * workspace, so refusing loudly is simpler and safer than a paging loop that
 * could itself silently drop rows.
 *
 * Shared source, filter, pagination, projection, count, and identity rules come
 * from the public SDK. A narrow package supplement rejects the missing or
 * contradictory omission, read-output, and unreadable-counter evidence
 * reproduced in pm-cli issue 1078. The returned rows are therefore safe for
 * mutation planning, resume reconciliation, and CSV export.
 *
 * @param envelope - Parsed canonical complete-list JSON output.
 * @returns Every certified full item row.
 * @throws {@link CommandError} naming every tripped signal and the counts.
 */
export function assertListAllComplete(envelope: unknown): PmItem[] {
  const record = asRecord(envelope);
  const sdkFindings = inspectCompleteListResult(envelope).findings
    .map((finding) => `${finding.code}: ${finding.message}`);
  const findings = record === undefined
    ? sdkFindings
    : [...sdkFindings, ...supplementalCompleteListFindings(record)];
  if (findings.length > 0 || record === undefined) {
    const count = record && typeof record.count === "number" ? record.count : "unknown";
    const total = record && typeof record.total === "number" ? record.total : "unknown";
    throw new CommandError(
      `pm list --all complete-corpus answer was refused: ${findings.join("; ")}; count=${count} of total=${total}. `
      + "A partial workspace read would corrupt import reconciliation or CSV export; retry the canonical strict unbounded read.",
    );
  }
  return certifyCompleteListResult(record).items as PmItem[];
}

/** Minimal spawn options the seam forwards to `spawnSync`. */
export interface PmSpawnOptions {
  /** Decoding requested for the child's captured output. */
  encoding: "utf-8";
  /** Read-buffer cap for the child's stdout. */
  maxBuffer: number;
}

/**
 * Injectable seam over the `pm` shell-out every complete-list reader uses.
 *
 * A parameter defaulting to the real `spawnPm`, so production callers are
 * unchanged while tests substitute a canned envelope - captured from the real
 * CLI and mutated - instead of mocking `child_process`.
 */
export type PmSpawn = (args: string[], options: PmSpawnOptions) => SpawnSyncReturns<string>;

/**
 * Normalize a dedup key value for stable matching. pm lower-cases tags on
 * storage, so a `csv-key:` tag written from "Fix Bug" comes back as
 * "fix bug"; we therefore fold the key to lower-case on BOTH write and lookup
 * so re-imports match (and thus update) instead of duplicating.
 */
function normalizeKeyValue(value: string): string {
  return value.trim().toLowerCase();
}

function encodeKeyTagValue(value: string): string {
  return encodeURIComponent(value);
}

/**
 * Percent-decode a value taken from an internal tag, tolerating bad input.
 *
 * Tag payloads are percent-encoded when written, but a hand-edited or
 * externally-created item can carry a malformed escape, which makes
 * `decodeURIComponent` throw. Rather than abort an export over one damaged tag,
 * the raw value is returned unchanged — so the caller may receive a still-encoded
 * string, and the return is not guaranteed to be decoded.
 *
 * @param value - Percent-encoded tag payload.
 * @returns The decoded value, or `value` itself when it cannot be decoded.
 */
function decodeKeyTagValue(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Normalize JavaScript's open-ended thrown-value channel for operator errors. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Parse a `--map csvHeader=field` spec (repeatable / comma-joined) into a
 * lookup from a normalized CSV header name to the canonical pm field name.
 * Example: `--map "Summary=title,Owner=tags"`.
 */
function parseFieldMap(spec: string | string[] | undefined): Record<string, string> {
  const map = Object.create(null) as Record<string, string>;
  if (spec === undefined) return { ...map };
  const parts = (Array.isArray(spec) ? spec : [spec]).flatMap((s) => s.split(","));
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) {
      throw new CommandError(
        `Invalid --map entry "${trimmed}"; expected csvHeader=field`,
        EXIT_CODE.USAGE,
      );
    }
    const from = trimmed.slice(0, eq).trim().toLowerCase();
    const to = trimmed.slice(eq + 1).trim().toLowerCase();
    if (!from || !to) {
      throw new CommandError(
        `Invalid --map entry "${trimmed}"; expected csvHeader=field`,
        EXIT_CODE.USAGE,
      );
    }
    map[from] = to;
  }
  return { ...map };
}

/**
 * Apply a field map to a list of header names, producing the effective
 * (canonical) header used for column lookup.
 */
function applyFieldMap(headers: string[], fieldMap: Record<string, string>): string[] {
  return headers.map((h) => Object.hasOwn(fieldMap, h) ? fieldMap[h] : h);
}

/**
 * Compute a simple Levenshtein edit distance between two lowercase strings.
 * Used only for "did you mean …?" suggestions, so a naive O(m*n) DP is fine.
 */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

/**
 * Suggest the closest match from `valid` for an unknown `input` string, or
 * undefined when nothing is close enough (distance > 3 and > half the input
 * length). Exposed for unit testing.
 */
function suggestClosest(input: string, valid: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestDist = Infinity;
  const normalizedInput = input.toLowerCase();
  for (const candidate of valid) {
    const dist = levenshtein(normalizedInput, candidate.toLowerCase());
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  if (best === undefined) return undefined;
  return bestDist <= 3 || bestDist <= Math.floor(input.length / 2) ? best : undefined;
}

/**
 * Validate that every `--map` target is a known pm import field. Returns a
 * list of helpful warning strings (empty when all targets are valid). Each
 * warning includes a "did you mean" suggestion when one is close.
 */
function validateFieldMapTargets(fieldMap: Record<string, string>): string[] {
  const warnings: string[] = [];
  const valid: readonly string[] = MAP_TARGETS;
  for (const [from, to] of Object.entries(fieldMap)) {
    if (!valid.includes(to)) {
      const suggestion = suggestClosest(to, valid);
      const hint = suggestion ? ` Did you mean '${suggestion}'?` : "";
      warnings.push(
        `--map target '${to}' (from '${from}') is not a known pm field.${hint} Valid fields: ${valid.join(", ")}`,
      );
    }
  }
  return warnings;
}

/**
 * Detect `--map` source headers that are not present in the CSV file. Returns a
 * list of warning strings with a suggestion for the closest actual header.
 */
function checkMapSourcesPresent(headers: string[], fieldMap: Record<string, string>): string[] {
  const warnings: string[] = [];
  for (const from of Object.keys(fieldMap)) {
    if (!headers.includes(from)) {
      const suggestion = suggestClosest(from, headers);
      const hint = suggestion ? ` Did you mean '${suggestion}'?` : "";
      warnings.push(
        `--map source '${from}' not found in CSV headers.${hint} Found: ${headers.join(", ") || "(none)"}`,
      );
    }
  }
  return warnings;
}

interface AutoFieldMapping {
  from: string;
  to: string;
}

interface FieldMapResolution {
  fieldMap: Record<string, string>;
  autoMappings: AutoFieldMapping[];
}

/**
 * Alias vocabulary used by `--auto-map` for import/validate. Mappings are
 * intentionally conservative: a target field is auto-mapped only when exactly
 * one alias candidate is present and the target is not already claimed by a
 * canonical header or explicit `--map`.
 */
const AUTO_MAP_ALIASES: Record<string, readonly string[]> = {
  title: ["summary", "name", "subject", "issue", "issue_title", "item", "task"],
  status: ["state", "workflow_state", "workflow status"],
  priority: ["rank", "prio", "importance"],
  tags: ["labels", "label", "tag"],
  deadline: ["due", "due_date", "due-date", "target_date", "target-date"],
  body: ["details", "notes"],
  parent: ["parent_id", "parent-id", "epic", "epic_id", "epic-id"],
  assignee: ["owner", "assigned_to", "assigned-to", "assigned"],
  sprint: ["iteration", "sprint_name", "sprint-name"],
  release: ["milestone", "version", "fix_version", "fix-version", "fixversion"],
  blocked_by: ["blocked-by", "depends_on", "depends-on", "dependency", "blocker", "blocked_by_id"],
};

/**
 * Resolve the effective header map for import/validate.
 *
 * Explicit `--map` entries always win. `--auto-map` only adds non-conflicting
 * alias mappings and never overrides an already-claimed canonical field.
 */
function resolveImportFieldMap(
  headers: string[],
  explicitMap: Record<string, string>,
  autoMap: boolean,
): FieldMapResolution {
  const fieldMap = Object.assign(Object.create(null) as Record<string, string>, explicitMap);
  if (!autoMap || headers.length === 0) return { fieldMap: { ...fieldMap }, autoMappings: [] };

  const headerCounts = new Map<string, number>();
  for (const header of headers) {
    headerCounts.set(header, (headerCounts.get(header) ?? 0) + 1);
  }

  const mappedHeaders = new Set<string>(Object.keys(fieldMap));
  const claimedTargets = new Set<string>(headers);
  for (const to of Object.values(fieldMap)) claimedTargets.add(to);

  const autoMappings: AutoFieldMapping[] = [];
  for (const [target, aliases] of Object.entries(AUTO_MAP_ALIASES)) {
    if (claimedTargets.has(target)) continue;
    const candidates = aliases.filter(
      (alias) => (headerCounts.get(alias) ?? 0) === 1 && !mappedHeaders.has(alias),
    );
    // Multiple candidates (e.g. both summary and name) is ambiguous: skip.
    if (candidates.length !== 1) continue;

    const from = candidates[0];
    fieldMap[from] = target;
    mappedHeaders.add(from);
    claimedTargets.add(target);
    autoMappings.push({ from, to: target });
  }

  return { fieldMap: { ...fieldMap }, autoMappings };
}

function formatAutoMappings(mappings: AutoFieldMapping[]): string {
  return mappings.map((m) => `${m.from}->${m.to}`).join(", ");
}

function autoMappingsToRecord(mappings: AutoFieldMapping[]): Record<string, string> {
  const record = Object.create(null) as Record<string, string>;
  for (const m of mappings) record[m.from] = m.to;
  return { ...record };
}

/**
 * Map an arbitrary status string (from the CSV) to a valid SDK status.
 * Falls back to "open".
 */
function normalizeStatus(raw: string): ItemStatus {
  const pinned = normalizePinnedStatus(raw);
  if (pinned !== undefined) return pinned as ItemStatus;
  const s = raw.trim().toLowerCase();
  const map: Record<string, ItemStatus> = {
    open: "open",
    todo: "open",
    new: "open",
    in_progress: "in_progress",
    wip: "in_progress",
    "in progress": "in_progress",
    doing: "in_progress",
    blocked: "blocked",
    on_hold: "blocked",
    "on hold": "blocked",
    closed: "closed",
    done: "closed",
    complete: "closed",
    completed: "closed",
    canceled: "canceled",
    cancelled: "canceled",
    draft: "draft",
  };
  return Object.hasOwn(map, s) ? map[s] : "open";
}

/**
 * Parse a comma-separated tags string into an array, stripping whitespace.
 */
function parseTags(raw: string): string[] {
  if (!raw.trim()) return [];
  return raw.split(",").map((t) => t.trim()).filter(Boolean);
}

/**
 * Stringify a tags array back to a semicolon-free comma-separated string
 * (safe to embed in a single CSV field).
 */
function stringifyTags(tags: string[] | undefined): string {
  if (!tags || tags.length === 0) return "";
  return tags.join(",");
}

/**
 * Validate and normalize a user-supplied `--encoding` value to a Node-supported
 * BufferEncoding. Accepts utf-8/utf8, utf16le, latin1. Throws USAGE otherwise.
 */
function resolveEncoding(raw: string | undefined): SupportedEncoding {
  if (raw === undefined || raw === "") return "utf-8";
  const lower = raw.trim().toLowerCase();
  if ((SUPPORTED_ENCODINGS as readonly string[]).includes(lower)) {
    return lower as SupportedEncoding;
  }
  throw new CommandError(
    `Unknown --encoding '${raw}'. Supported: ${SUPPORTED_ENCODINGS.join(", ")}`,
    EXIT_CODE.USAGE,
  );
}

/**
 * Read rows from a CSV file, returning header and data rows separately.
 * Skips fully-empty rows. Decodes with the given encoding (default utf-8).
 */
function readCSVFile(
  filePath: string,
  delimiter: string,
  encoding: SupportedEncoding = "utf-8",
  skipHeaders = false,
  admittedDigest?: string,
  admittedMaxBytes?: number,
): { headers: string[]; dataRows: string[][] } {
  const bytes = admittedDigest === undefined ? readFileSync(filePath) : readAdmittedSource(filePath, admittedDigest, admittedMaxBytes);
  const text = stripBOM(decodeText(bytes, encoding));
  const rows = parseCSV(text, delimiter).filter((r) =>
    r.some((f) => f.trim() !== "")
  );

  if (rows.length === 0) {
    return { headers: [], dataRows: [] };
  }

  if (skipHeaders) {
    // No header row in the file: map columns positionally to the canonical
    // import order. Every row (including the first) is a data row.
    return { headers: [...POSITIONAL_COLUMNS], dataRows: rows };
  }

  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const dataRows = rows.slice(1);
  return { headers, dataRows };
}

// ---------------------------------------------------------------------------
// Shared import core — used by `csv import` and the csv-import importer so both
// share one code path (mapping, coercion, idempotent upsert, counts).
// ---------------------------------------------------------------------------

interface CsvImportOptions {
  /** Opt in to a complete bounded admission pass before atomic materialization. */
  admission?: AdmissionOptions;
  /** Trusted SDK diagnostic observer; target guards run after each mutation boundary callback. */
  onAdmissionBoundary?: (phase: "targets_read" | "before_write" | "before_compensate", id?: string) => void | Promise<void>;
  delimiter: string;
  dryRun: boolean;
  fieldMap: Record<string, string>;
  /** Auto-map well-known third-party headers (summary->title, owner->assignee, ...). */
  autoMap?: boolean;
  /** Canonical pm field whose value is the dedup key (e.g. "title" or "id"). */
  keyField?: string;
  /** File text encoding to decode the source with (default utf-8). */
  encoding?: SupportedEncoding;
  /** Optional provenance label recorded on imported items via the csv_source field. */
  source?: string;
  /** Row-level filter: only rows matching every set criterion are imported. */
  filter?: ImportRowFilter;
  /** The CSV file has no header row; map columns positionally to POSITIONAL_COLUMNS. */
  skipHeaders?: boolean;
  /** Stream the file row-by-row instead of loading it fully into memory. */
  stream?: boolean;
  /**
   * Import under one workspace SDK-coordinated, crash-recoverable transaction
   * (pm-cli >= 2026.7.19 `commitWorkspaceTransaction`). On failure the
   * coordinator attempts reverse-order compensation: creates are closed on a
   * best-effort basis and updates restore their captured prior state unless
   * another writer intervened. An interrupted
   * run resumes from the durable journal, while a failed compensation remains
   * transaction-marked so an operator can inspect and reconcile it before a
   * retry. Incompatible with `--stream` (an unbounded stream cannot be one
   * transaction).
   */
  atomic?: boolean;
  /**
   * Bound commit coordinator for the atomic path. Bound by the command path
   * and importer capability from the host-injected `ctx.sdk`, so a copied
   * extension never tries to resolve the host package through its own module
   * tree. Atomic import refuses when an incompatible host omits this primitive.
   */
  commitTransaction?: (options: {
    transactionId: string;
    author: string;
    steps: readonly WorkspaceTransactionStep[];
    lockTtlSeconds?: number;
    lockWaitMs?: number;
    onTransition?: CommitWorkspaceTransactionOptions["onTransition"];
  }) => Promise<WorkspaceTransactionCommitResult>;
  /** Author attributed to the atomic transaction journal (defaults to `pm-csv`). */
  atomicAuthor?: string;
}

/**
 * Row-level import filter. Mirrors the `csv export` filter semantics exactly:
 *   - `status` matches the row's *normalized* SDK status (so `done` matches
 *     `--status closed`, just like export filters on the stored status).
 *   - `type` matches the row's raw `type` value case-insensitively.
 *   - `priority` matches the row's parsed integer priority.
 * Any unset criterion is a wildcard. Rows that fail are skipped (not imported)
 * and counted in the result's `skipped` total.
 */
interface ImportRowFilter {
  status?: ItemStatus;
  type?: string;
  priority?: number;
}

interface ImportResult {
  imported: number;
  updated: number;
  skipped: number;
  /** Subset of `skipped` attributable to a row not matching the import filter. */
  filtered: number;
  /** Auto-applied alias mappings when `--auto-map` is enabled. */
  autoMappings: AutoFieldMapping[];
  errors: string[];
  previews: Record<string, unknown>[];
  /** Helpful warnings about unknown --map targets or missing source headers. */
  fieldMapWarnings: string[];
  /** Relations that the import did not write, with the reason. */
  relationsLeftOut: string[];
}

/** Create the canonical empty receipt shared by every CSV import engine. */
function createImportResult(): ImportResult {
  return {
    imported: 0,
    updated: 0,
    skipped: 0,
    filtered: 0,
    autoMappings: [],
    errors: [],
    previews: [],
    fieldMapWarnings: [],
    relationsLeftOut: [],
  };
}

interface ParsedRow {
  title: string;
  status?: ItemStatus;
  priority?: number;
  tags: string[];
  type?: string;
  deadline?: string;
  body?: string;
  parent?: string;
  assignee?: string;
  sprint?: string;
  release?: string;
  blocked_by?: string;
  description?: string;
  close_reason?: string;
  completed_at?: string;
}

/**
 * Build the canonical field accessor for a header row + data row.
 */
function rowFields(
  headers: string[],
  row: string[],
): { get: (name: string) => string; parsed: ParsedRow } {
  const col = (name: string): number => headers.indexOf(name);
  const get = (name: string): string => {
    const idx = col(name);
    return idx >= 0 ? (row[idx] ?? "").trim() : "";
  };

  // A lone dash stands for "nothing" in many tables, and the pm command would read it as "take the standard input".
  const text = (name: string): string | undefined => ["", "-"].includes(get(name)) ? undefined : row[col(name)];
  const rawStatus = get("status");
  const rawPriority = get("priority");
  const priority = rawPriority ? parseInt(rawPriority, 10) : undefined;

  return {
    get,
    parsed: {
      title: get("title"),
      status: rawStatus ? normalizeStatus(rawStatus) : undefined,
      priority: priority !== undefined && !isNaN(priority) ? priority : undefined,
      tags: parseTags(get("tags")),
      type: get("type") || undefined,
      // pm has no milestone/due_date fields; map deadline (accept legacy header).
      deadline: get("deadline") || get("due_date") || undefined,
      body: get("body") ? row[col("body")] : undefined,
      parent: get("parent") || undefined,
      assignee: get("assignee") || undefined,
      sprint: get("sprint") || undefined,
      release: get("release") || undefined,
      // Accept both blocked_by and a friendlier blocked-by header.
      blocked_by: get("blocked_by") || get("blocked-by") || undefined,
      description: text("description"),
      close_reason: text("close_reason"),
      completed_at: text("completed_at")?.trim(),
    },
  };
}

/**
 * Parse the `--status`/`--type`/`--priority` import filter flags into a
 * normalized {@link ImportRowFilter}. Mirrors export filter semantics:
 *   - status is normalized through {@link normalizeStatus} so the same alias
 *     vocabulary as a CSV `status` cell applies (e.g. `--status done` matches
 *     rows whose status normalizes to `closed`).
 *   - priority must be an integer; a non-integer is a USAGE error.
 *   - type is matched case-insensitively (lower-cased here and at compare time).
 * Returns `undefined` when no filter flag is set (the common no-filter path).
 */
function parseImportFilter(
  statusRaw: string | undefined,
  typeRaw: string | undefined,
  priorityRaw: string | undefined,
): ImportRowFilter | undefined {
  const status = statusRaw && statusRaw.trim() ? normalizeStatus(statusRaw) : undefined;
  const type = typeRaw && typeRaw.trim() ? typeRaw.trim().toLowerCase() : undefined;
  let priority: number | undefined;
  if (priorityRaw !== undefined && priorityRaw.trim() !== "") {
    const n = Number(priorityRaw.trim());
    if (!Number.isInteger(n)) {
      throw new CommandError(
        `Invalid --priority filter '${priorityRaw}'; expected an integer.`,
        EXIT_CODE.USAGE,
      );
    }
    priority = n;
  }
  if (status === undefined && type === undefined && priority === undefined) {
    return undefined;
  }
  return { status, type, priority };
}

/**
 * Pure predicate: does a parsed row satisfy every set filter criterion?
 * Unset criteria are wildcards. Exposed for unit testing.
 */
function rowMatchesFilter(row: ParsedRow, filter: ImportRowFilter | undefined, defaultStatus: ItemStatus = "open"): boolean {
  if (!filter) return true;
  if (filter.status !== undefined && (row.status ?? defaultStatus) !== filter.status) return false;
  if (filter.type !== undefined && (row.type ?? "").toLowerCase() !== filter.type) return false;
  if (filter.priority !== undefined && row.priority !== filter.priority) return false;
  return true;
}

/**
 * List existing items once and build a lookup from csv-key provenance value to
 * item id, for idempotent upsert. The complete-list answer must be COMPLETE — a
 * truncated answer silently missing keys would turn upserts into duplicate
 * creates — so the envelope's receipt is checked before any key is read.
 */
function loadKeyIndex(pmRoot: string, spawn: PmSpawn = spawnPm): KeyIndex {
  const result = spawn(
    completeListArgs(pmRoot),
    { encoding: "utf-8", maxBuffer: pmListMaxBuffer() },
  );
  // Route a stdout overrun (status: null, empty stderr, ENOBUFS) through
  // assertPmOutputFit as a hard, named error instead of the generic
  // "pm list --all failed" the old `result.error` branch reported. An overrun is
  // a size problem, not a pm failure: a too-large workspace would otherwise
  // surface as a bare Node message and send the operator to pm's stderr instead
  // of to PM_LIST_MAX_BUFFER, and — worse — a null status combined with this
  // package's `status !== 0` guard would degrade into an empty key index,
  // turning every upsert into a duplicate create.
  assertPmOutputFit(result, "pm list --all");
  if (result.status !== 0) {
    throw new CommandError(result.stderr?.trim() || "pm list --all failed");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    // Fail closed. Returning an empty index here says "no keys exist", which is
    // indistinguishable from an empty workspace and makes --upsert CREATE
    // DUPLICATES for every row whose key it could not see. That is the same
    // silent-partial failure the completeness gate below exists to stop, so the
    // two paths must agree.
    throw new CommandError(
      "Could not parse `pm list --all --json` output while building the upsert key index. "
        + "Refusing rather than treating an unreadable response as an empty workspace, "
        + "which would make --upsert create duplicates.",
    );
  }
  return csvKeyIndex(assertListAllComplete(parsed));
}

/** What a keyed import knows about the tracker: the item of each key, and the items that an export names by their id. */
class KeyIndex extends Map<string, string> {
  private readonly own = new Map<string, { id: string; createdAt: string }>();
  /** Own items whose id a row has without their time of creation, so the row means another item. */
  private readonly others: string[] = [];
  /** The id and the time of creation in the first row of the file. */
  private first: { id: string; createdAt: string } | undefined;

  /** Remember the first row, also when the import leaves it out. */
  see(id: string, createdAt: string): void {
    this.first ??= { id, createdAt: createdAt.trim() };
  }

  /**
   * Say that a file without a key is an export of this tracker when its first row is one of the items. Every row becomes
   * a new item then, which is rarely what someone wants who edited an export. One item is read for it, and an item that
   * cannot be read is no reason to stop an import.
   */
  async reportOwnExport(pmRoot: string, call: PmCall = callPm): Promise<void> {
    const { id, createdAt } = this.first ?? { id: "", createdAt: "" };
    if (!id || !createdAt || id.startsWith("-")) return;
    const { status, stdout } = await call(["--path", pmRoot, "get", id, "--json", "--full"], pmListMaxBuffer());
    if (status !== 0) return;
    const { item } = JSON.parse(stdout) as { item: PmItem };
    // pm also finds an item by a part of its id, but the key id needs all of it.
    if (normalizeKeyValue(item.id) !== normalizeKeyValue(id) || item.created_at !== createdAt) return;
    console.error(
      `This file looks like an export of this tracker: its first row is ${item.id}. Without --key every row means a new item. ` +
        "To change the items themselves, use --key id, or pm csv checkout and pm csv apply.",
    );
  }

  /** Remember an item of the tracker under its id. */
  addOwn({ id, created_at }: Pick<PmItem, "id" | "created_at">): void {
    this.own.set(normalizeKeyValue(id), { id, createdAt: created_at ?? "" });
  }

  /**
   * Find the item that a row means. With the key `id`, a row of an export of this tracker means the item itself. Another
   * tracker can have the same id by chance, so the time of creation has to be the same too.
   */
  find(field: string, value: string, createdAt: string): string | undefined {
    const key = normalizeKeyValue(value), own = field === "id" ? this.own.get(key) : undefined;
    // The text has to be the same: a parsed time would accept a day that does not exist as the day after.
    if (own && own.createdAt !== "" && createdAt.trim() === own.createdAt) return own.id;
    // An earlier import of the same rows made items with this key. Those are the ones that the file means.
    const known = this.get(key);
    if (own && known === undefined) this.others.push(own.id);
    return known;
  }

  /** Say that rows with the id of an own item do not mean that item, and how to change it. */
  reportOthers(): void {
    if (this.others.length === 0) return;
    console.error(
      `${this.others.length} row(s) have the id of an item of this tracker and no or another created_at, such as ${this.others[0]}, so they mean a new item and not that one. ` +
        "To change the items themselves, keep the created_at column of the export, or use pm csv checkout and pm csv apply.",
    );
  }
}

/** Build only the package-owned provenance-key index from a certified native read. */
function csvKeyIndex(items: readonly Pick<PmItem, "id" | "tags" | "created_at">[]): KeyIndex {
  const index = new KeyIndex();
  for (const item of items) {
    index.addOwn(item);
    for (const tag of item.tags ?? []) {
      if (tag.startsWith(KEY_TAG_PREFIX)) {
        index.set(
          normalizeKeyValue(decodeKeyTagValue(tag.slice(KEY_TAG_PREFIX.length))),
          item.id,
        );
      }
    }
  }
  return index;
}

/**
 * Process a single data row against the resolved headers, updating the shared
 * {@link ImportResult} in place. Extracted so the in-memory and streaming
 * import paths share one code path for filtering, dry-run preview, and upsert.
 */
async function processImportRow(
  pmRoot: string,
  headers: string[],
  row: string[],
  lineNo: number,
  opts: CsvImportOptions,
  keyIndex: KeyIndex,
  result: ImportResult,
  links: FileLinks,
): Promise<void> {
  const { get, parsed } = rowFields(headers, row);
  links.see(get("id"));
  keyIndex.see(get("id"), get("created_at"));

  if (!parsed.title) {
    const msg = `Row ${lineNo}: skipping — 'title' is empty`;
    console.error(msg);
    result.skipped++;
    return;
  }

  // Row-level filter (mirrors export filter semantics): skip non-matching
  // rows BEFORE any create/update so they never become pm items.
  if (!rowMatchesFilter(parsed, opts.filter)) {
    result.skipped++;
    result.filtered++;
    return;
  }

  const keyValue = opts.keyField ? get(opts.keyField) : "";
  const existingId = keyValue ? keyIndex.find(opts.keyField!, keyValue, get("created_at")) : undefined;

  if (opts.dryRun) {
    result.previews.push({
      action: existingId ? "update" : "create",
      ...parsed,
      status: parsed.status ?? (existingId ? undefined : "open"),
      ...(opts.keyField ? { key: keyValue } : {}),
      ...(opts.source ? { csv_source: opts.source } : {}),
    });
    if (existingId) result.updated++;
    else result.imported++;
    return;
  }

  const named = { parent: parsed.parent, blocked_by: parsed.blocked_by, blockers: blockerNames(get("blockers")) };
  parsed.parent = links.now(named.parent, Boolean(existingId));
  parsed.blocked_by = links.now(named.blocked_by, Boolean(existingId));
  try {
    if (existingId) {
      await upsertUpdate(pmRoot, existingId, parsed, opts.source);
      links.add(lineNo, get("id"), existingId, named, true);
      result.updated++;
    } else {
      const newId = await upsertCreate(pmRoot, parsed, opts.keyField ? keyValue : undefined, opts.source);
      if (opts.keyField && keyValue && newId) keyIndex.set(normalizeKeyValue(keyValue), newId);
      links.add(lineNo, get("id"), newId, named, false);
      result.imported++;
    }
  } catch (err: unknown) {
    const msg = `Row ${lineNo}: ${existingId ? "update" : "create"} failed — ${errorMessage(err)}`;
    console.error(msg);
    result.errors.push(msg);
    result.skipped++;
  }
}

/**
 * Validate the resolved header map, throwing a helpful error when the required
 * `title` column or the `--key` column is missing. Shared by both import paths.
 */
function assertImportHeaders(headers: string[], opts: CsvImportOptions): void {
  if (!headers.includes("title")) {
    throw new CommandError(
      `CSV is missing required 'title' column (after --map). Found: ${headers.join(", ") || "(none)"}`,
      EXIT_CODE.USAGE,
    );
  }
  if (opts.keyField && !headers.includes(opts.keyField)) {
    // There is at least the title column here.
    throw new CommandError(
      `--key column '${opts.keyField}' not found in CSV. Found: ${headers.join(", ")}`,
      EXIT_CODE.USAGE,
    );
  }
}

/**
 * Compute and log field-mapping validation warnings, returning them for the
 * caller to store in the {@link ImportResult}. Shared by both import paths.
 */
function computeFieldMapWarnings(
  rawHeaders: string[],
  fieldMap: Record<string, string>,
): string[] {
  const warnings = [
    ...validateFieldMapTargets(fieldMap),
    ...checkMapSourcesPresent(rawHeaders, fieldMap),
  ];
  for (const w of warnings) console.error(`Warning: ${w}`);
  return warnings;
}

/** Resolve, validate, and report one raw import header set. */
function resolveImportHeaders(
  rawHeaders: string[],
  opts: CsvImportOptions,
): { headers: string[]; autoMappings: AutoFieldMapping[]; fieldMapWarnings: string[] } {
  const fieldMapWarnings = computeFieldMapWarnings(rawHeaders, opts.fieldMap);
  const mapResolution = resolveImportFieldMap(rawHeaders, opts.fieldMap, opts.autoMap ?? false);
  const headers = applyFieldMap(rawHeaders, mapResolution.fieldMap);
  assertImportHeaders(headers, opts);
  return { headers, autoMappings: mapResolution.autoMappings, fieldMapWarnings };
}

/** Read and resolve the shared in-memory prelude for normal and atomic imports. */
function prepareInMemoryImport(
  filePath: string,
  opts: CsvImportOptions,
  admittedDigest?: string,
): {
  rawHeaders: string[];
  dataRows: string[][];
  result: ImportResult;
  resolvedHeaders: ReturnType<typeof resolveImportHeaders> | undefined;
} {
  const { headers: rawHeaders, dataRows } = readCSVFile(
    filePath,
    opts.delimiter,
    opts.encoding ?? "utf-8",
    opts.skipHeaders ?? false,
    admittedDigest,
    opts.admission?.maxAtomicBytes,
  );
  return {
    rawHeaders,
    dataRows,
    result: createImportResult(),
    resolvedHeaders: rawHeaders.length > 0 ? resolveImportHeaders(rawHeaders, opts) : undefined,
  };
}

/**
 * Write the relations that waited for other rows.
 *
 * A relation that cannot be written is left out and listed in the receipt; the
 * item stays, and its row is no error. pm can refuse one because of another
 * that comes later: an item cannot go below its own child before the child has
 * moved. Refused ones are therefore tried again while one more succeeds.
 */
async function writeOpenLinks(pmRoot: string, links: FileLinks, result: ImportResult): Promise<void> {
  /** Tell and list a relation that this import did not write. */
  const leaveOut = (item: string, { line, option, name }: OpenLink, reason: string): void => {
    const text = `Row ${line}: ${{ "--parent": "parent", "--blocked-by": "blocked_by", "--dep": "blocker" }[option]} ${name} of ${item} was not written: ${reason}`.replaceAll("\0", "\\0");
    console.error(text);
    result.relationsLeftOut.push(text);
  };
  let open: { item: string; links: OpenLink[] }[] = [];
  for (const { item, links: all } of links.open()) {
    const { write, leftOut } = chooseLinks(all, all.some(({ option, value }) => option === "--dep" && value) ? await readBlockers(pmRoot, item) : []);
    for (const [link, reason] of leftOut) leaveOut(item, link, reason);
    if (write.length > 0) open.push({ item, links: write });
  }
  /** Update an item and return why pm refused it. Without an exit status nobody knows what was written. */
  const refusal = async (item: string, some: OpenLink[]): Promise<string | undefined> => {
    const values = some.flatMap(({ option, value }) => [option, option === "--dep" ? `id=${value},kind=blocked_by,source_kind=csv` : value!]);
    // A value with a NUL byte can be no argument, and the call throws.
    try {
      const update = await callPm(["--path", pmRoot, "update", item, ...values], pmListMaxBuffer());
      return refusalReason(update, describePmNullStatus(update, "update"));
    } catch (error) { return (error as Error).message; }
  };
  for (let before = Infinity; open.length;) {
    const reasons = new Map<OpenLink, string>();
    for (const entry of open) {
      if (entry.links.length > 1 && await refusal(entry.item, entry.links) === undefined) { entry.links = []; continue; }
      for (const link of entry.links) {
        const reason = await refusal(entry.item, [link]);
        if (reason !== undefined) reasons.set(link, reason);
      }
      entry.links = entry.links.filter((link) => reasons.has(link));
    }
    open = open.filter(({ links: left }) => left.length);
    if (reasons.size >= before) {
      for (const { item, links: left } of open) for (const link of left) leaveOut(item, link, reasons.get(link)!);
      return;
    }
    before = reasons.size;
  }
}

/** The blockers that an item has now, or nothing when it cannot be read. */
async function readBlockers(pmRoot: string, id: string, call: PmCall = callPm): Promise<string[] | undefined> {
  const { status, stdout } = await call(["--path", pmRoot, "get", id, "--json", "--full"], pmListMaxBuffer());
  return status === 0 ? blockersOf((JSON.parse(stdout) as { item: PmItem }).item) : undefined;
}

/** Process one complete in-memory row set through the shared mutation core. */
async function processImportRows(
  pmRoot: string,
  dataRows: string[][],
  headers: string[],
  opts: CsvImportOptions,
  result: ImportResult,
): Promise<void> {
  const keyIndex = opts.keyField ? loadKeyIndex(pmRoot) : new KeyIndex();
  const links = new FileLinks(dataRows.map((row) => row[headers.indexOf("id")]?.trim() ?? ""));
  for (let rowIndex = 0; rowIndex < dataRows.length; rowIndex++) {
    const lineNo = opts.skipHeaders ? rowIndex + 1 : rowIndex + 2;
    await processImportRow(pmRoot, headers, dataRows[rowIndex], lineNo, opts, keyIndex, result, links);
  }
  keyIndex.reportOthers();
  if (!opts.keyField) await keyIndex.reportOwnExport(pmRoot);
  await writeOpenLinks(pmRoot, links, result);
}

/**
 * Import CSV rows into a pm tracker as items.
 *
 * Rejects rather than throws when `--atomic` is combined with `--stream`: the
 * two are genuinely incompatible, because a bounded transaction plan needs the
 * whole row set in hand and a stream is unbounded. Returning a rejected promise
 * keeps the failure on the same channel as the rest of the async path.
 *
 * @param pmRoot - Tracker root passed through to the pm CLI.
 * @param filePath - CSV file to read.
 * @param opts - Import behaviour, including the atomic and stream modes.
 * @returns The import outcome; rejects with a {@link CommandError} on a usage
 *          conflict or an unreadable file.
 */
async function importCSV(pmRoot: string, filePath: string, opts: CsvImportOptions): Promise<ImportResult> {
  if (opts.admission !== undefined) {
    if (!opts.atomic || opts.stream) throw new AdmissionRefusal("csv_admission_options", "CSV admission apply requires --atomic without --stream.");
    const admission = parseAdmissionOptions({ ...parseAdmissionOptions(opts.admission), mode: "full", delimiter: opts.delimiter,
      fieldMap: opts.fieldMap, autoMap: opts.autoMap ?? false, encoding: opts.encoding ?? "utf-8", skipHeaders: opts.skipHeaders ?? false, filter: opts.filter });
    const captured: CsvImportOptions = { ...opts, delimiter: admission.delimiter, fieldMap: admission.fieldMap, encoding: admission.encoding,
      autoMap: admission.autoMap, skipHeaders: admission.skipHeaders, filter: admission.filter, admission };
    return withWorkspaceExtensions(pmRoot, () => withSettings(pmRoot, admissionSettingsChanged, async () => {
      captured.filter = normalizeAdmissionFilter(admission.filter, await readSettings(pmRoot));
      const receipt = await admitCSV(pmRoot, filePath, admission);
      assertCSVAdmission(receipt);
      return importCSVAtomic(pmRoot, filePath, captured, receipt.digest);
    }));
  }
  if (opts.atomic && opts.stream) {
    return Promise.reject(
      new CommandError(
        "--atomic cannot be combined with --stream: an unbounded stream cannot be committed as one bounded transaction.",
        EXIT_CODE.USAGE,
      ),
    );
  }
  const run = opts.atomic ? importCSVAtomic : opts.stream ? importCSVStreaming : importCSVInMemory;
  return withStatuses(pmRoot, () => run(pmRoot, filePath, opts));
}

/**
 * In-memory import: reads the full file, resolves the header map, and processes
 * every data row. Used when `--stream` is not set (the default).
 */
async function importCSVInMemory(pmRoot: string, filePath: string, opts: CsvImportOptions): Promise<ImportResult> {
  const { dataRows, result, resolvedHeaders } = prepareInMemoryImport(filePath, opts);
  if (!resolvedHeaders) return result;

  // Pre-load the dedup index whenever upserting, including dry-run: a preview
  // that labels an existing key as a create is not a truthful preview.
  result.fieldMapWarnings = resolvedHeaders.fieldMapWarnings;
  result.autoMappings = resolvedHeaders.autoMappings;
  await processImportRows(pmRoot, dataRows, resolvedHeaders.headers, opts, result);
  return result;
}

/** Import an already captured table through the existing mapping, upsert and mutation core.
 * Callers own structural/strict validation; this entry never rereads a mutable input file.
 */
export async function importParsedCSV(pmRoot: string, table: string[][], opts: Pick<CsvImportOptions, "delimiter" | "fieldMap" | "dryRun" | "keyField">): Promise<ImportResult> {
  const resolved = resolveImportHeaders(table[0], opts);
  const result = createImportResult();
  result.fieldMapWarnings = resolved.fieldMapWarnings;
  result.autoMappings = resolved.autoMappings;
  await withStatuses(pmRoot, () => processImportRows(pmRoot, table.slice(1), resolved.headers, opts, result));
  return result;
}

// ---------------------------------------------------------------------------
// Atomic import (pm-cli >= 2026.7.19 commitWorkspaceTransaction)
// ---------------------------------------------------------------------------

/**
 * SHA-1 fingerprint of the exact parsed content being imported (raw headers +
 * every data row). Folded into the transaction id so editing a file in place
 * changes the id (see deriveTransactionId).
 */
function fingerprintContent(rawHeaders: string[], dataRows: string[][]): string {
  return createHash("sha1")
    .update(JSON.stringify({ headers: rawHeaders, rows: dataRows }))
    .digest("hex");
}

/**
 * Derive a stable, resumable transaction id from the absolute import file path
 * AND a fingerprint of the exact rows being imported:
 * `csv-import-<sha1(absPath + separator + contentFingerprint)>` (12 hex chars).
 *
 * The content fingerprint is essential. Resume matching keys on `rowIndex`, so
 * an id derived from the path ALONE would let a later import of *different*
 * content at the same path reuse the old `csv-txrow:#<n>` markers — `inspect()`
 * would treat the new rows as already applied and silently skip them, reporting
 * a successful import that changed nothing. Folding the content into the id
 * means: the SAME file re-run after a crash keeps the same id (resumes from the
 * journal, no duplicates), while editing the file in place yields a NEW id (a
 * fresh import that applies the new contents) — never a stale skip.
 */
function deriveTransactionId(absoluteFilePath: string, contentFingerprint: string): string {
  const hash = createHash("sha1")
    .update(absoluteFilePath)
    .update("\x1f")  // unit-separator between path and content
    .update(contentFingerprint)
    .digest("hex")
    .slice(0, 12);
  return `csv-import-${hash}`;
}

/**
 * Public helper: the atomic transaction id that `pm csv import <file> --atomic`
 * derives for the given file and options (reads and parses the file exactly as
 * the importer does). Exposed so callers/tests can correlate items to their
 * originating atomic import without re-implementing the derivation.
 */
export function atomicTransactionId(
  filePath: string,
  opts: { delimiter?: string; encoding?: SupportedEncoding; skipHeaders?: boolean } = {},
): string {
  const { headers: rawHeaders, dataRows } = readCSVFile(
    filePath,
    resolveDelimiter(opts.delimiter),
    opts.encoding ?? "utf-8",
    opts.skipHeaders ?? false,
  );
  return deriveTransactionId(resolve(filePath), fingerprintContent(rawHeaders, dataRows));
}

/** Bind a CSV step to its format, operation, target, and original row. */
function atomicStepId(rowIndex: number, existingId: string | undefined, revision?: string, creation?: string): string {
  const operation = existingId ? `update-${existingId}` : creation ? `create-${creation}` : "create";
  return `csv-import-v${UPDATE_COMPENSATION_VERSION}-${operation}-row-${rowIndex}${revision === undefined ? "" : `-revision-${revision}`}`;
}

/**
 * Recover the original plan's update targets and create roles from SDK journal
 * step identities. Mutable CSV key tags cannot retarget an interrupted update
 * or turn a previously planned create into an update. Incompatible identities
 * refuse replay before any mutation. The SDK reads and validates the journal,
 * because its file format changed in pm CLI 2026.12.24: each step is appended.
 */
export async function loadAtomicBindings(pmRoot: string, transactionId: string): Promise<{ bindings: Map<number, string | undefined>; status?: string | null; revisions?: Map<number, string>; creations?: Map<number, string> }> {
  const bindings = new Map<number, string | undefined>();
  let journal: WorkspaceTransactionJournal | undefined;
  try { journal = await readWorkspaceTransaction(pmRoot, transactionId); }
  catch { throw new CommandError("The recorded atomic journal cannot be read. Preserve its audit and reconcile the original attempt before retrying or previewing this import.", EXIT_CODE.USAGE); }
  if (!journal) return { bindings };
  if (journal.schemaVersion !== 1) {
    throw new CommandError(`Workspace transaction ${transactionId} journal does not match the supplied plan: incompatible CSV journal identity. Refusing before transaction coordination.`);
  }
  const revisions = new Map<number, string>();
  const creations = new Map<number, string>();
  const pattern = new RegExp(String.raw`^csv-import-v${UPDATE_COMPENSATION_VERSION}-(?:create(?:-(.+))?|update-(.+))-row-(\d+)(?:-revision-(absent|[a-f0-9]{64}))?$`);
  for (const id of journal.stepIds) {
    const match = pattern.exec(id);
    if (!match) throw new CommandError(`Workspace transaction ${transactionId} journal does not match the supplied plan: incompatible CSV step identity.`);
    bindings.set(Number(match[3]), match[2]);
    if (match[4] !== undefined) revisions.set(Number(match[3]), match[4]);
    if (match[1] !== undefined) creations.set(Number(match[3]), match[1]);
  }
  return { bindings, status: journal.status, ...(revisions.size ? { revisions } : {}), ...(creations.size ? { creations } : {}) };
}

/**
 * Load every item stamped with this transaction's per-row ownership marker
 * (`csv-txrow:<transactionId>#<rowIndex>`) and build a single lookup the step
 * `inspect()` uses to detect rows already applied by a prior (interrupted) run:
 *   - byRowIndex: rowIndex -> item id
 *
 * For creates, the per-row marker is the source of truth for resume: it makes
 * matching per-row-precise, so a CSV with duplicate titles or duplicate keys
 * can never trick inspect() into skipping the wrong row. The batch-level
 * `csv-tx:<transactionId>` marker is also stamped (handy for scanning) but is
 * NOT used for matching. Only items carrying a per-row marker for THIS
 * transaction are included, so pre-existing items this transaction never
 * touched are never mistaken for already-applied steps. Updates additionally
 * inspect immutable history and bind their targets through journal step ids,
 * so removing mutable tags cannot retarget an interrupted update.
 *
 * Presence of the row marker — NOT item status — is the applied signal. A row
 * whose CSV `status` is `closed`/`canceled` is legitimately imported as a
 * closed item (upsertCreate/upsertUpdate apply the row's status, routing
 * terminal transitions through `pm close --reason`), so it must
 * still be recognized on resume and never re-imported. Conversely a
 * successfully compensated create must NOT be recognized:
 * `compensateCreate()` removes the markers only after closure succeeds or the
 * item is already confirmed closed, so a compensated
 * tombstone carries no marker and a post-rollback retry re-imports its row. If
 * closure fails, both markers remain and make the orphan discoverable for
 * reconciliation. (This is why matching by marker-presence is correct for both
 * a legitimately-closed applied row and a rolled-back one; see
 * compensateCreate.)
 */
function loadAppliedByTransaction(
  pmRoot: string,
  transactionId: string,
  spawn: PmSpawn = spawnPm,
): { byRowIndex: Map<number, string> } {
  const rowMarkerPrefix = `${TX_ROW_TAG_PREFIX}${transactionId}${TX_ROW_TAG_SEPARATOR}`;
  const r = spawn(completeListArgs(pmRoot), {
    encoding: "utf-8",
    maxBuffer: pmListMaxBuffer(),
  });
  // A stdout overrun kills the child with `status: null` and an empty stderr;
  // the previous guard (`r.error || r.status !== 0`) then returned an EMPTY map,
  // so inspect() concluded "nothing was applied" and a resumed atomic import
  // silently re-imported every already-applied row — wrong data, not a crash.
  // Route unusable null-status output through {@link assertPmOutputFit} as a
  // hard, named error. The following non-zero branch rejects ordinary command failures.
  // Parse failures and incomplete envelopes below also refuse the resume scan;
  // none of these unreadable states may become an empty applied-row map.
  assertPmOutputFit(r, "pm list --all");
  // Fail closed on both failure shapes, for the same reason the completeness
  // gate below refuses: an empty resume map says "nothing was applied", so a
  // resume RE-IMPORTS rows that already landed. An unreadable answer is not an
  // empty answer.
  if (r.status !== 0) {
    throw new CommandError(
      r.stderr?.trim()
        || "pm list --all failed while scanning for applied rows. Refusing rather than "
           + "treating an unreadable response as an empty transaction, which would re-import applied rows.",
    );
  }
  let items: PmItem[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(r.stdout);
  } catch {
    throw new CommandError(
      "Could not parse `pm list --all --json` output while scanning for applied rows. "
        + "Refusing rather than treating an unreadable response as an empty transaction, "
        + "which would re-import rows that already landed.",
    );
  }
  // An incomplete envelope must refuse here, NOT degrade to an empty map: a
  // resume scan that misses applied rows silently re-imports them (wrong
  // data, the exact failure this package exists to prevent).
  items = assertListAllComplete(parsed);
  return csvAppliedIndex(items, rowMarkerPrefix);
}

/** Share per-row provenance interpretation between legacy CLI and admitted SDK reads. */
function csvAppliedIndex(items: readonly Pick<PmItem, "id" | "tags">[], rowMarkerPrefix: string): { byRowIndex: Map<number, string> } {
  const byRowIndex = new Map<number, string>();
  for (const item of items) {
    for (const tag of item.tags ?? []) {
      if (!tag.startsWith(rowMarkerPrefix)) continue;
      const rowIndexStr = tag.slice(rowMarkerPrefix.length);
      const rowIndex = Number.parseInt(rowIndexStr, 10);
      if (Number.isInteger(rowIndex)) byRowIndex.set(rowIndex, item.id);
    }
  }
  return { byRowIndex };
}

/**
 * Return the current status of an item id, or `undefined` when the item no
 * longer exists. Used by the compensation guard so `pm close` is only invoked
 * on items that still exist and are not already closed (closing a closed item
 * is a pm error).
 *
 * Outside of a pm command this lookup starts a `pm get` process. It caps stdout
 * at {@link pmListMaxBuffer} and routes a buffer overrun through
 * {@link assertPmOutputFit} as a hard, named error. Previously an overrun left
 * `status: null`, which `status !== 0` mapped onto `undefined` — i.e. a
 * too-large item was silently reported as "does not exist", and the
 * compensation guard then skipped a close it should have run. A genuine
 * non-zero exit (item truly absent, or a failed lookup such as the
 * `fake-get-fail` regression) still returns `undefined` unchanged.
 */
async function itemStatus(pmRoot: string, id: string, call: PmCall = callPm): Promise<ItemStatus | undefined> {
  const r = await call(["--path", pmRoot, "get", id, "--json"], pmListMaxBuffer());
  assertPmOutputFit(r, "get");
  if (r.status !== 0) return undefined;
  try {
    const parsed = JSON.parse(r.stdout);
    return (parsed.item?.status ?? parsed.status) as ItemStatus | undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read an item's status without letting a compensation-only lookup abort the
 * remaining best-effort sweep. `undefined` deliberately means either absent or
 * unverified; neither is positive evidence that an open item became closed.
 */
async function compensationItemStatus(pmRoot: string, id: string): Promise<ItemStatus | undefined> {
  try {
    return await itemStatus(pmRoot, id);
  } catch {
    return undefined;
  }
}

/**
 * Idempotently undo one row's create. First closes a still-open item via
 * `pm close` (NOT delete, to avoid the known history-resurrection issue), then
 * strips this transaction's ownership markers (`markers`) only after the item
 * is confirmed closed.
 *
 * Stripping the markers after closure makes marker-presence a correct
 * reconciliation signal: a compensated row no longer carries a marker, so a
 * post-rollback retry re-imports it, while a *successfully* imported row (even
 * one whose CSV status is `closed`/`canceled`) keeps its marker and is resumed
 * idempotently. If the close fails, the markers deliberately remain so the open
 * orphan can be found by transaction id and reconciled before retrying. The
 * strip also runs for an item that was already closed; every step tolerates a
 * missing item / absent tag, so repeated compensation is a safe no-op.
 *
 * The status lookup itself is also tolerated: if `itemStatus` throws (a stdout
 * overrun or a signal kill on the `pm get`), the throw is caught and this row's
 * compensation becomes a no-op rather than aborting the sweep. The hard error is
 * kept on the import READ path ({@link loadAppliedByTransaction}, and the
 * verification `itemStatus` in {@link upsertCreate}), where a wrong answer is
 * the real danger; here the danger is aborting a best-effort rollback mid-sweep
 * and leaving every later applied create un-compensated.
 */
async function compensateCreate(
  pmRoot: string,
  id: string,
  markers: readonly string[] = [],
  reason: string = "atomic csv import rolled back",
): Promise<void> {
  // A failed status lookup is a no-op for this row and must never abort the
  // sweep over the remaining applied creates. The item remains marked for
  // reconciliation when it still exists.
  const status = await compensationItemStatus(pmRoot, id);
  if (status === undefined) return; // absent or unverified; never invent closure
  if (status !== "closed") {
    // Compensation records the rollback outcome through the normal close contract.
    const closeResult = await callPm(csvCloseArgs(pmRoot, id, reason, "The failed CSV import leaves no active created item.", "Closing the created item as CSV import compensation."), pmListMaxBuffer());
    if (closeResult.status !== 0) {
      // A non-zero receipt is not proof either way: the close may have persisted
      // before its receipt failed. Re-read the item and clean markers only with
      // exact terminal evidence; otherwise retain identity for reconciliation.
      const postCloseStatus = await compensationItemStatus(pmRoot, id);
      if (postCloseStatus !== "closed") {
        console.error(`atomic import: compensation close failed for ${id}: ${failureReason(closeResult, "close")}`);
        return;
      }
    }
  }
  if (markers.length > 0) {
    const markerCleanup = await callPm(["--path", pmRoot, "update", id, "--remove-tags", markers.join(","), ...mutationScopeArguments({}, "patch")], pmListMaxBuffer());
    if (markerCleanup.status !== 0) {
      console.error(`atomic import: compensation marker cleanup failed for ${id}: ${failureReason(markerCleanup, "update")}`);
    }
  }
}

/**
 * Atomic in-memory import: every row that would CREATE an item becomes one
 * {@link WorkspaceTransactionStep} committed under a single workspace
 * SDK-coordinated, crash-recoverable transaction. On success the same
 * {@link ImportResult} as the non-atomic path is returned (counts derived from
 * the committed step results). On failure the coordinator attempts reverse-
 * order compensation, but callers receive a conservative reconciliation
 * warning because create cleanup is best-effort and concurrent writers can
 * prevent safe update compensation. An interrupted run resumes from the
 * durable journal (inspect() skips already applied rows).
 */
async function importCSVAtomicInternal(
  pmRoot: string,
  filePath: string,
  opts: CsvImportOptions,
  prepared: ReturnType<typeof prepareInMemoryImport>,
  targets: AdmissionTargetChecks,
  bindingSnapshot?: Awaited<ReturnType<typeof loadAtomicBindings>>,
): Promise<ImportResult> {
  const { rawHeaders, dataRows, result, resolvedHeaders } = prepared;
  if (!resolvedHeaders) return result;
  result.fieldMapWarnings = resolvedHeaders.fieldMapWarnings;
  result.autoMappings = resolvedHeaders.autoMappings;

  // A dry-run atomic import just previews like the non-atomic path (no
  // transaction is committed, nothing is written).
  if (opts.dryRun && opts.admission === undefined) {
    const existing = await loadAtomicBindings(pmRoot, deriveTransactionId(resolve(filePath), fingerprintContent(rawHeaders, dataRows)));
    if (existing.status === "compensating") throw new CommandError("Pending atomic compensation must be recovered with the original import options before previewing new work; dry-run did not modify the journal.", EXIT_CODE.USAGE);
    await processImportRows(pmRoot, dataRows, resolvedHeaders.headers, opts, result);
    return result;
  }

  const commitTransaction = opts.commitTransaction;
  if (!commitTransaction && !opts.dryRun) {
    throw new CommandError(
      "--atomic requires the host-injected commitWorkspaceTransaction SDK primitive. Upgrade the pm CLI and invoke pm-csv through the pm host.",
      EXIT_CODE.USAGE,
    );
  }

  // Fingerprint the exact parsed content (raw headers + all data rows) so that
  // editing the file in place yields a fresh transaction id instead of reusing
  // stale per-row markers from a previous import of different content.
  const admissionPreview = opts.admission === undefined ? undefined : requireAdmissionCapability(nativeSdk.previewItemMutations);
  const transactionId = opts.admission === undefined ? deriveTransactionId(resolve(filePath), fingerprintContent(rawHeaders, dataRows))
    : `csv-import-${requireAdmissionCapability(nativeSdk.deriveMutationTransactionId)(JSON.stringify([
      "admitted-v1", resolve(filePath), rawHeaders, dataRows, Object.entries(opts.fieldMap).sort(), opts.autoMap, opts.keyField ?? "",
      [opts.filter?.status, opts.filter?.type, opts.filter?.priority], opts.skipHeaders, opts.source ?? "", settingsDigest(await readSettings(pmRoot)),
    ]))}`;
  const author = opts.atomicAuthor ?? "pm-csv";
  let rollback: Promise<SettingsSnapshot> | undefined;
  const ownershipTag = `${TX_TAG_PREFIX}${transactionId}`;
  // Per-row ownership marker source of truth: `csv-txrow:<transactionId>#<rowIndex>`.
  const rowTagFor = (rowIndex: number): string =>
    `${TX_ROW_TAG_PREFIX}${transactionId}${TX_ROW_TAG_SEPARATOR}${rowIndex}`;

  // Detect rows a prior interrupted run already applied (resumability) plus
  // the dedup index for --key upsert decisions, both from one fresh scan.
  const { bindings, status: journalStatus, revisions, creations } = bindingSnapshot ?? await loadAtomicBindings(pmRoot, transactionId);
  if (opts.admission !== undefined && opts.dryRun && journalStatus === "compensating") {
    throw new AdmissionRefusal("csv_admission_target_changed", "Recover the retained atomic compensation with the original options before previewing this import; dry-run did not modify the journal.");
  }
  const admittedItems = opts.admission === undefined ? undefined : certifyCompleteListResult(await listAllComplete({}, { pmRoot })).items;
  const applied = admittedItems === undefined ? loadAppliedByTransaction(pmRoot, transactionId)
    : csvAppliedIndex(admittedItems, `${TX_ROW_TAG_PREFIX}${transactionId}${TX_ROW_TAG_SEPARATOR}`);
  const keyIndex = admittedItems === undefined ? (opts.keyField ? loadKeyIndex(pmRoot) : new KeyIndex()) : csvKeyIndex(admittedItems);
  // In-batch duplicate-KEY guard: keys already claimed by an earlier planned
  // CREATE in THIS run (the keyIndex is not updated during planning, so
  // without this guard two rows sharing a not-yet-existing key would both
  // plan as create and produce duplicate items). A later row repeating a
  // claimed key is skipped with a clear per-row warning (see README).
  const claimedKeys = new Map<string, number>();

  interface PlannedRow {
    rowIndex: number;
    lineNo: number;
    parsed: ParsedRow;
    keyValue: string;
    createdAt: string;
    existingId: string | undefined;
    isUpdate: boolean;
    revision?: string;
    creation?: string;
    /** The status of the existing item before this row, also after an earlier row of the same item. */
    before?: string;
  }
  const planned: PlannedRow[] = [];
  const statuses = new Map((admittedItems ?? []).map(({ id, status }) => [id, status as string]));
  const planningSettings = await readSettings(pmRoot);
  const defaultStatus = opts.admission === undefined ? undefined : resolveRuntimeStatusRegistry(planningSettings.schema).open_status;

  for (let rowIndex = 0; rowIndex < dataRows.length; rowIndex++) {
    const lineNo = opts.skipHeaders ? rowIndex + 1 : rowIndex + 2;
    const row = dataRows[rowIndex];
    // Compute the field accessor once and reuse for both `parsed` and the
    // --key value (previously rowFields() was called twice per row).
    const { get, parsed } = rowFields(resolvedHeaders.headers, row);
    keyIndex.see(get("id"), get("created_at"));

    if (!parsed.title) {
      console.error(`Row ${lineNo}: skipping — 'title' is empty`);
      result.skipped++;
      continue;
    }
    if (!rowMatchesFilter(parsed, opts.filter, defaultStatus)) {
      result.skipped++;
      result.filtered++;
      continue;
    }
    const keyValue = opts.keyField ? get(opts.keyField) : "";
    const normalizedKey = keyValue ? normalizeKeyValue(keyValue) : "";
    // In-batch duplicate-key guard: an earlier planned CREATE in this run
    // already claimed this key. The first item does not exist yet at apply
    // time, so rather than fold a dependent update (the transaction primitive
    // treats steps as independent) we skip the duplicate with a clear warning.
    if (normalizedKey && claimedKeys.has(normalizedKey)) {
      const firstRow = claimedKeys.get(normalizedKey)!;
      console.error(
        `Row ${lineNo}: skipping — key '${keyValue}' duplicates row ${
          opts.skipHeaders ? firstRow + 1 : firstRow + 2
        } which is already planned as a create in this --atomic import`,
      );
      result.skipped++;
      continue;
    }
    const existingId = bindings.has(rowIndex) ? bindings.get(rowIndex)
      : normalizedKey ? keyIndex.find(opts.keyField!, keyValue, get("created_at")) : undefined;
    if (normalizedKey && !existingId) claimedKeys.set(normalizedKey, rowIndex);
    const revision = opts.admission === undefined ? undefined : revisions?.get(rowIndex) ??
      (existingId ? await targets.revision(existingId) : "absent");
    const creation = revision === undefined || existingId ? undefined : nativeSdk.normalizeItemId(
      requireAdmissionCapability(nativeSdk.deriveMutationTransactionId)(`${transactionId}:${rowIndex}`), (await readSettings(pmRoot)).id_prefix);
    if (creations?.has(rowIndex) && creations.get(rowIndex) !== creation) throw new AdmissionRefusal("csv_admission_target_changed", "A recorded creation identity differs from this admitted source domain. Reconcile the retained journal before applying.");
    planned.push({ rowIndex, lineNo, parsed, keyValue, createdAt: get("created_at"), existingId, isUpdate: Boolean(existingId), revision, creation, before: existingId && statuses.get(existingId) });
    if (existingId && parsed.status) statuses.set(existingId, parsed.status);
  }

  if (opts.admission !== undefined) {
    await opts.onAdmissionBoundary?.("targets_read");
    if (bindings.size === 0) {
      const latest = await loadAtomicBindings(pmRoot, transactionId);
      if (latest.bindings.size > 0) return importCSVAtomicInternal(pmRoot, filePath, opts, { ...prepared, result: createImportResult() }, targets, latest);
    }
  }
  keyIndex.reportOthers();
  if (!opts.keyField) await keyIndex.reportOwnExport(pmRoot);

  // Recheck current scope before the SDK can reuse a committed journal receipt.
  if (bindings.size && (planned.length !== bindings.size || planned.some(row => !bindings.has(row.rowIndex)))) {
    throw new CommandError("An existing atomic CSV journal has a different recorded row domain. Resume with its original filters, mappings and key options to finish recovery; no new journal or successful empty receipt was produced.", EXIT_CODE.USAGE);
  }
  // In particular, legacy creates may carry an unreviewed focus-inherited parent.
  const comparisonSettings = planningSettings;
  const sequences = new Map<string, PlannedRow[]>();
  for (const row of planned) if (row.revision !== undefined && row.isUpdate) {
    const rows = sequences.get(row.existingId!) ?? [];
    rows.push(row); sequences.set(row.existingId!, rows);
  }
  const sequenceHeads = new Map<string, string>();
  /** Share ordered target progress between preview, durable step inspection and per-write revision guards. */
  const admittedRowState = async (row: PlannedRow): Promise<{ revision: string; applied: boolean }> => {
    const sequence = sequences.get(row.existingId!);
    if (sequence) {
      const state = await targets.sequence(row.existingId!, row.revision!, sequence.map(entry => rowTagFor(entry.rowIndex)));
      sequenceHeads.set(row.existingId!, state.revision);
      return { revision: state.revision, applied: state.completed >= sequence.indexOf(row) };
    }
    const revision = await targets.revision(row.existingId ?? row.creation!, row.revision, rowTagFor(row.rowIndex));
    return { revision, applied: revision !== row.revision };
  };
  const admittedApplied = new Set<number>();
  for (const row of planned) {
    const owned = applied.byRowIndex.get(row.rowIndex);
    if (row.revision !== undefined) {
      if ((await admittedRowState(row)).applied) admittedApplied.add(row.rowIndex);
    }
    if (!owned || row.isUpdate) continue;
    const document = await readUpdateDocument(pmRoot, owned);
    /** Closing an item takes its assignee and its blocker away, so a finished row does not expect them while the item is closed. */
    const kept = (key: "assignee" | "blocked_by"): string | undefined =>
      row.parsed.status === "closed" && document.metadata.status === "closed" && document.metadata[key] === undefined ? undefined : row.parsed[key];
    if (!matchesMutationScope(document, { parent: row.parsed.parent, assignee: kept("assignee"),
      sprint: row.parsed.sprint, release: row.parsed.release, blockedBy: kept("blocked_by"),
      ...(!row.parsed.blocked_by ? { dep: [] } : {}) }, comparisonSettings, undefined, "patch")) {
      throw new CommandError("Atomic CSV replay scope differs from the reviewed rows. Reconcile current parent, assignment, planning and dependency fields before importing again.", EXIT_CODE.USAGE);
    }
  }

  if (opts.admission !== undefined) {
    await verifySettings(pmRoot);
    const pending: BulkItemMutation[] = planned.filter(row => !admittedApplied.has(row.rowIndex)).map(row => ({
      op: row.isUpdate ? "update" : "create", id: row.existingId ?? row.creation!,
      options: nativeCsvOptions(row.parsed, comparisonSettings, row.isUpdate, row.isUpdate ? undefined : row.keyValue, opts.source, [ownershipTag, rowTagFor(row.rowIndex)], row.before),
    }));
    if (pending.length) {
      try { await admissionPreview!({ pmRoot, author, transactionId: `csv-admit-preview-${transactionId}`, mutations: pending }); }
      catch (error) {
        throw admissionPreviewFailure(error);
      }
    }
  }

  if (opts.dryRun) {
    for (const row of planned) {
      result.previews.push({ action: admittedApplied.has(row.rowIndex) ? "unchanged" : row.isUpdate ? "update" : "create",
        ...nativeCsvOptions(row.parsed, comparisonSettings, row.isUpdate, row.isUpdate ? undefined : row.keyValue, opts.source, [ownershipTag, rowTagFor(row.rowIndex)], row.before) });
      if (admittedApplied.has(row.rowIndex)) continue;
      if (row.isUpdate) result.updated++; else result.imported++;
    }
    return result;
  }

  // Build one transaction step per row to be written (create or update).
  //   - create: apply() shells out to the same `pm create` as the non-atomic
  //     path (parity) plus the csv-tx batch marker AND the per-row marker;
  //     compensate() closes the created id.
  //   - update (--key match): apply() updates the pre-existing item and stamps
  //     both markers; prepareCompensation captures prior state before apply;
  //     compensate restores it under the item lock after a history check.
  //
  // Resume/compensation matching is per-row-precise via the per-row marker
  // (csv-txrow:<transactionId>#<rowIndex>), so duplicate titles or duplicate
  // keys in the CSV cannot trick inspect() into skipping the wrong row or
  // compensate() into closing the wrong item. Each step keeps a closure-local
  // `appliedId` set by apply() so the coordinator's compensation pass (which
  // re-runs inspect() to decide whether a step needs compensating) sees
  // `state: "applied"` for items created during THIS run — not just for items
  // left over from a prior interrupted run (which the pre-run `applied` lookup
  // already detects).
  const wrote = new Set<number>();
  const steps: WorkspaceTransactionStep[] = planned.map((row) => {
    const stepId = atomicStepId(row.rowIndex, row.existingId, row.revision, row.creation);
    const rowTag = rowTagFor(row.rowIndex);
    // Set by apply() in this run; undefined before that or on a fresh resume.
    let appliedId: string | undefined;
    const inspect = async (): Promise<WorkspaceTransactionStepInspection> => {
      if (row.revision !== undefined) {
        return (await admittedRowState(row)).applied ? { state: "applied", result: row.existingId ?? row.creation! } : { state: "pending" };
      }
      if (row.isUpdate) {
        return inspectUpdate(pmRoot, row.existingId!, rowTag, row.parsed.status === "closed" || row.parsed.status === "canceled");
      }
      // A step applied earlier in THIS run (apply() captured the id).
      if (appliedId) return { state: "applied", result: appliedId };
      // A prior interrupted run already applied this row: an item carries this
      // transaction's per-row marker for THIS rowIndex. Per-row-precise, so
      // duplicate titles/keys cannot match the wrong row.
      const id = applied.byRowIndex.get(row.rowIndex);
      if (id) return { state: "applied", result: id };
      return { state: "pending" };
    };
    const apply = async (): Promise<WorkspaceTransactionJsonValue | undefined> => inSettingsTransaction(pmRoot, () => withSettingsFence(pmRoot, async () => {
      const ownershipTags = [ownershipTag, rowTag];
      if (row.revision !== undefined) {
        await opts.onAdmissionBoundary?.("before_write", row.existingId ?? row.creation!);
        await verifySettings(pmRoot);
        await targets.revision(row.existingId ?? row.creation!, sequenceHeads.get(row.existingId!) ?? row.revision);
        if (!row.isUpdate && opts.keyField && row.keyValue && csvKeyIndex(certifyCompleteListResult(await listAllComplete({}, { pmRoot })).items).find(opts.keyField, row.keyValue, row.createdAt) !== undefined) {
          throw new AdmissionRefusal("csv_admission_target_changed", "A key appeared after admission planning. Re-read current SDK state and preview a fresh import before writing.");
        }
        const options = nativeCsvOptions(row.parsed, comparisonSettings, row.isUpdate, row.isUpdate ? undefined : row.keyValue, opts.source, ownershipTags, row.before);
        if (row.isUpdate) await updateNativeCsv(row.existingId!, { ...options, author, message: `${rowTag}:apply` }, { pmRoot });
        else await createNativeCsv({ ...options, id: row.creation, author, message: `${rowTag}:create` }, { pmRoot });
        appliedId = row.existingId ?? row.creation!;
        wrote.add(row.rowIndex);
        if (sequences.has(row.existingId!)) await admittedRowState(row);
        return appliedId;
      }
      if (row.isUpdate) {
        await upsertUpdate(pmRoot, row.existingId!, row.parsed, opts.source, ownershipTags, `${rowTag}:apply`);
        appliedId = row.existingId!;
        return row.existingId!;
      }
      const newId = await upsertCreate(
        pmRoot,
        row.parsed,
        opts.keyField ? row.keyValue : undefined,
        opts.source,
        ownershipTags,
      );
      appliedId = newId;
      return newId;
    }));
    const prepareCompensation = async (): Promise<WorkspaceTransactionJsonValue | undefined> =>
      row.isUpdate ? inSettingsTransaction(pmRoot, () => withSettingsFence(pmRoot, () => captureUpdateCompensation(pmRoot, row.existingId!, rowTag, author))) : undefined;
    const compensate = async (data?: WorkspaceTransactionJsonValue): Promise<void> => {
      rollback ??= captureSettings(pmRoot, opts.admission === undefined ? importSettingsChanged : admissionSettingsChanged);
      const snapshot = await rollback;
      return inSettingsTransaction(pmRoot, () => useSettings(pmRoot, snapshot, () => withSettingsFence(pmRoot, async () => {
      if (row.isUpdate) {
        await compensateUpdate(pmRoot, row.existingId!, rowTag, author, data);
        return;
      }
      // Prefer the id captured by apply() in this run; fall back to the
      // pre-run per-row lookup (resume-compensation of a prior run's applied step).
      const id = appliedId ?? row.creation ?? applied.byRowIndex.get(row.rowIndex);
      // Strip both markers so the rolled-back row is no longer recognized as
      // applied on a retry (marker-presence — not status — is the applied signal).
      if (typeof id === "string" && id) {
        if (row.revision !== undefined) {
          await opts.onAdmissionBoundary?.("before_compensate", id);
          await verifySettings(pmRoot);
          const current = await readUpdateDocument(pmRoot, id);
          const registry = resolveRuntimeStatusRegistry(snapshot.settings.schema);
          // pm refuses to close a terminal item again, so a row imported as closed only records the reason.
          const status = isTerminalStatus(current.metadata.status, registry) ? undefined : registry.close_status;
          const options = { ...buildMutationIntent({ parent: current.metadata.parent, assignee: current.metadata.assignee,
            sprint: current.metadata.sprint, release: current.metadata.release, blockedBy: current.metadata.blocked_by,
            status, closeReason: "Atomic CSV import rolled back", author, message: `${rowTag}:compensate` }, "patch"), removeTags: [rowTag, ownershipTag] };
          await targets.revision(id, "owned", rowTag);
          await updateNativeCsv(id, options, { pmRoot });
        } else await compensateCreate(pmRoot, id, [rowTag, ownershipTag]);
      }
      })));
    };
    return { id: stepId, inspect, apply, prepareCompensation, compensate };
  });

  let committed: WorkspaceTransactionCommitResult;
  try {
    committed = await commitTransaction!({ transactionId, author, steps, onTransition: event => {
      if (journalStatus === "compensating" && ["compensated", "prepared"].includes(event.transition)) {
        throw new CommandError("Pending atomic compensation was recovered. Inspect the retained audit and retry the original import; this attempt did not restart forward work.", EXIT_CODE.USAGE);
      }
    } });
  } catch (err: unknown) {
    rethrowSettingsChange(err, opts.admission === undefined ? importSettingsChanged : admissionSettingsChanged);
    const admissionFailure = findAdmissionFailure(err);
    if (admissionFailure) throw admissionFailure;
    const msg = errorMessage(err);
    // The coordinator invokes compensations in reverse order, but this package
    // cannot prove a clean tracker: create cleanup deliberately tolerates an
    // unavailable status lookup or failed close so the remaining sweep can
    // continue, and update compensation refuses concurrent-writer conflicts.
    throw new CommandError(
      `Atomic CSV import failed. The transaction coordinator attempted reverse-order compensation, but pm-csv cannot claim a clean tracker: created items are closed on a best-effort basis, and pre-existing updates restore captured prior values unless a conflict prevents safe compensation. Mutations from transaction ${transactionId} may remain; inspect and reconcile that transaction before retrying. Underlying error: ${msg}`,
      EXIT_CODE.GENERIC_FAILURE,
    );
  }
  await verifySettings(pmRoot);

  // Tally the ImportResult from the committed step results. Each committed
  // result is the created/updated item id. Only rows that were NOT already
  // applied at the start of this run (i.e. newly committed by this attempt)
  // count toward imported/updated — resumed rows from a prior interrupted run
  // are already in the tracker and must not be double-counted.
  for (const row of planned) {
    const stepId = atomicStepId(row.rowIndex, row.existingId, row.revision, row.creation);
    const res = Object.hasOwn(committed.results, stepId) ? committed.results[stepId] : undefined;
    if (res === undefined) continue;
    const alreadyApplied = row.revision === undefined ? applied.byRowIndex.has(row.rowIndex) : !wrote.has(row.rowIndex);
    if (alreadyApplied) continue;
    if (row.isUpdate) result.updated++;
    else result.imported++;
  }
  return result;
}

/** Pin atomic planning, retry inspection and row batches to one settings revision. */
async function importCSVAtomic(pmRoot: string, filePath: string, opts: CsvImportOptions, admittedDigest?: string): Promise<ImportResult> {
  pmRoot = resolve(pmRoot); filePath = resolve(filePath);
  const captured = { ...opts, fieldMap: { ...opts.fieldMap }, filter: opts.filter ? { ...opts.filter } : undefined };
  const prepared = prepareInMemoryImport(filePath, captured, admittedDigest);
  return withAdmissionTargetChecks(pmRoot, targets => {
    if (captured.dryRun || !captured.commitTransaction) return importCSVAtomicInternal(pmRoot, filePath, captured, prepared, targets);
    return withSettings(pmRoot, captured.admission === undefined ? importSettingsChanged : admissionSettingsChanged, () => importCSVAtomicInternal(pmRoot, filePath, captured, prepared, targets));
  });
}

/** Keep settings drift within the existing command error family. */
function importSettingsChanged(): CommandError {
  return new CommandError("csv_settings_changed: Settings changed during atomic import. Inspect compensation and preview current settings before retrying.", EXIT_CODE.USAGE, "csv_settings_changed");
}

/**
 * Streaming import: reads the file via a readable stream so large CSV files
 * are never fully loaded into memory. The header row (or positional
 * {@link POSITIONAL_COLUMNS} when `--skip-headers` is set) is resolved from the
 * first row, then every subsequent row is processed and upserted immediately.
 */
async function importCSVStreaming(pmRoot: string, filePath: string, opts: CsvImportOptions): Promise<ImportResult> {
  const result = createImportResult();

  let headers: string[] = [];
  let headerResolved = opts.skipHeaders ?? false;
  let logicalRowIndex = 0;

  if (headerResolved) {
    // --skip-headers: no header row in the file; use positional column order.
    const resolvedHeaders = resolveImportHeaders([...POSITIONAL_COLUMNS], opts);
    headers = resolvedHeaders.headers;
    result.fieldMapWarnings = resolvedHeaders.fieldMapWarnings;
    result.autoMappings = resolvedHeaders.autoMappings;
  }

  // Load only after the input header has been validated so malformed input
  // reports its CSV error before any workspace lookup is attempted.
  let keyIndex = new KeyIndex();
  if (headerResolved && opts.keyField) keyIndex = loadKeyIndex(pmRoot);
  /** Without an `id` column no row can be named, so every value is written with its row. */
  const linksFor = (): FileLinks => new FileLinks(headers.includes("id") ? undefined : []);
  let links = linksFor();

  await streamCSVFile(filePath, opts.delimiter, opts.encoding ?? "utf-8", async (row: string[]) => {
    logicalRowIndex++;
    // Skip fully-empty rows (mirrors the in-memory filter).
    if (!row.some((f) => f.trim() !== "")) return;

    if (!headerResolved) {
      const resolvedHeaders = resolveImportHeaders(row.map((header) => header.trim().toLowerCase()), opts);
      headers = resolvedHeaders.headers;
      result.fieldMapWarnings = resolvedHeaders.fieldMapWarnings;
      result.autoMappings = resolvedHeaders.autoMappings;
      headerResolved = true;
      links = linksFor();
      if (opts.keyField) keyIndex = loadKeyIndex(pmRoot);
      return;
    }

    const lineNo = logicalRowIndex;
    await processImportRow(pmRoot, headers, row, lineNo, opts, keyIndex, result, links);
  });
  keyIndex.reportOthers();
  if (!opts.keyField) await keyIndex.reportOwnExport(pmRoot);
  await writeOpenLinks(pmRoot, links, result);

  return result;
}

/**
 * Append the relational/planning field flags shared by create and update.
 * Flag names verified against the installed `pm create`/`pm update` contracts:
 * --parent, --assignee, --sprint, --release, --blocked-by.
 */
function csvRelationalOptions(p: ParsedRow): Pick<NonNullable<Parameters<typeof createNativeCsv>[0]>, "parent" | "assignee" | "sprint" | "release" | "blockedBy"> {
  // Updates own only nonempty cells. Absent/empty cells preserve current state,
  // including all dependency edges; create mode still suppresses ambient defaults.
  return Object.fromEntries(Object.entries({ parent: p.parent, assignee: p.assignee,
    sprint: p.sprint, release: p.release, blockedBy: p.blocked_by }).filter(([, value]) => value !== undefined));
}

/** Render the same selected scope options used by admitted native mutations. */
function appendRelationalArgs(args: string[], p: ParsedRow, mode: "create" | "patch"): void {
  args.push(...mutationScopeArguments(csvRelationalOptions(p), mode));
}

/** Append item fields shared by create and update mutation commands. */
function appendMutableItemArgs(args: string[], p: ParsedRow, preserveEmptyBody: boolean): void {
  if (preserveEmptyBody ? p.body !== undefined : Boolean(p.body)) args.push("--body", p.body ?? "");
  if (p.description) args.push("--description", p.description);
  if (p.priority !== undefined) args.push("--priority", String(p.priority));
  if (p.type) args.push("--type", p.type);
  if (p.deadline) args.push("--deadline", p.deadline);
  appendRelationalArgs(args, p, preserveEmptyBody ? "patch" : "create");
}

/** Build a normal validated close with factual CSV provenance and outcome fields. */
function csvCloseArgs(pmRoot: string, id: string, reason: string, expected: string, actual: string): string[] {
  return ["--path", pmRoot, "close", id, "--reason", reason,
    "--resolution", reason, "--expected-result", expected, "--actual-result", actual];
}

/**
 * Build the `pm close --reason` text for an imported row whose CSV status is
 * terminal (`closed`/`canceled`) and whose `close_reason` is empty. Since
 * pm-cli 2026.8.3 the CLI enforces governance.require_close_reason on every
 * `closed` transition, so the reason states the import provenance factually
 * instead of inventing an outcome (e.g. "completed") that the source never
 * recorded.
 */
function importCloseReason(status: string, source?: string): string {
  const origin = source ? ` from ${source}` : "";
  return `Imported${origin} (source status: ${status})`;
}

/** Native options shared by admitted previews and apply; SDK owns field and lifecycle normalization. */
function nativeCsvOptions(p: ParsedRow, settings: PmSettings, update: boolean, keyValue: string | undefined, source: string | undefined, ownershipTags: string[], before?: string): NonNullable<Parameters<typeof createNativeCsv>[0]> {
  const tags = [...p.tags, ...(!update && keyValue ? [`${KEY_TAG_PREFIX}${encodeKeyTagValue(normalizeKeyValue(keyValue))}`] : []),
    ...(source ? [`${SOURCE_TAG_PREFIX}${encodeKeyTagValue(source)}`] : []), ...ownershipTags];
  const values = buildMutationIntent({ title: p.title, ...(p.type ? { type: p.type } : {}), ...(p.status ? { status: p.status } : {}),
    ...(!update && p.status === undefined ? { status: resolveRuntimeStatusRegistry(settings.schema).open_status } : {}),
    ...(p.priority !== undefined ? { priority: p.priority } : {}), ...(p.body !== undefined ? { body: p.body } : {}),
    ...(p.description ? { description: p.description } : {}),
    ...(p.deadline ? { deadline: p.deadline } : {}), ...csvRelationalOptions(p),
    ...(update ? { addTags: tags } : { tags: tags.join(",") }) }, update ? "patch" : "create");
  const options = update ? values : pinCreateDefaults(values, settings);
  const registry = resolveRuntimeStatusRegistry(settings.schema), status = options.status ?? before;
  if (status !== undefined && isTerminalStatus(status, registry)) {
    // An item that ended already keeps its reason when the cell is empty.
    const reason = p.close_reason ?? (status === before ? undefined : importCloseReason(status, source));
    if (reason !== undefined) options.closeReason = reason;
    // pm 2026.12.29 and older refuse the day on create for a finished status of the project's own (unbraind/pm-cli#1931).
    if (p.completed_at && (status === registry.close_status || (update && endOf(status) === "closed"))) options.completedAt = p.completed_at;
  }
  return options;
}

/** The day of completion of a row in a finished status of the project's own. */
const ownEndDay = (p: ParsedRow): string | undefined => p.status !== "closed" && endOf(p.status) === "closed" ? p.completed_at : undefined;

/** Store that day in a second step. A failure says nothing about what was written, so the message names the item to look at. */
async function storeOwnEndDay(pmRoot: string, id: string, title: string, day: string): Promise<void> {
  const result = await callPm(["--path", pmRoot, "update", id, "--completed-at", day], pmListMaxBuffer());
  if (result.status === 0) return;
  throw new Error(`item ${id} was created for the row (title '${title}'), but its completed_at may be missing: ${[result.stderr, result.error].filter(Boolean).map(String).join(" ").trim()}. Check the item by id before importing the row again.`);
}

/**
 * Create a new item, optionally carrying a csv-key provenance tag. Returns the
 * new id (empty string when `pm create` did not report one AND the row is not
 * terminal-closed — see below).
 *
 * A terminal `closed` status cannot be set at create time: `pm create --status
 * closed` is rejected with close_reason_required (governance.require_close_reason
 * is enforced since pm-cli 2026.8.3 and create has no --reason flag). Such rows
 * are created as `open` and immediately transitioned through `pm close --reason`
 * with the reason of the row, or with the factual import provenance
 * ({@link importCloseReason}). `canceled` is not gated by that policy and is
 * still set directly at create time, together with the reason of the row.
 *
 * GUARANTEE (and its limits): the create-then-close sequence for a `closed` row
 * is NOT atomic — the item is already persisted as `open` when the close runs.
 * Two failure modes are handled so a failed row is never left as a silent,
 * undiscoverable orphan that a retry without `--key-field` would duplicate:
 *
 *   1. `pm create` succeeded but no id could be recovered (unparseable / id-less
 *      JSON). The close cannot be applied and the orphan cannot be compensated
 *      without its id, so this is a HARD FAILURE: an error is thrown (the row is
 *      reported as failed, never as a silent success), naming the title so the
 *      operator can find and reconcile the open orphan manually. The created
 *      open item is left behind in this one unrecoverable case.
 *   2. `pm close` failed after the item was persisted as open. The orphan is
 *      compensated (closed) via {@link compensateCreate} with explicit rollback
 *      outcome fields, so a verified cleanup leaves no open orphan and a retry re-imports
 *      it. If
 *      compensation also fails, the thrown error carries the created id and
 *      states the item was left open, so the partial state is actionable and a
 *      retry can reconcile it.
 *
 * An id-less successful receipt is therefore a hard error for every status,
 * never a silent successful import.
 */
async function upsertCreate(
  pmRoot: string,
  p: ParsedRow,
  keyValue?: string,
  source?: string,
  extraTags?: string[],
): Promise<string> {
  const tags = [...p.tags];
  // Encode the lower-cased key so the stored tag matches the lookup index
  // regardless of pm's tag case-folding (see normalizeKeyValue).
  if (keyValue) tags.push(`${KEY_TAG_PREFIX}${encodeKeyTagValue(normalizeKeyValue(keyValue))}`);
  // Provenance for the schema-registered csv_source field, persisted as a tag
  // since the CLI exposes no scalar setter for extension-registered fields.
  if (source) tags.push(`${SOURCE_TAG_PREFIX}${encodeKeyTagValue(source)}`);
  // Atomic-import ownership marker (csv-tx:<transactionId>) stamped on every
  // item created inside a transaction so inspect()/compensate() can find it.
  if (extraTags && extraTags.length > 0) tags.push(...extraTags);

  // See the function docstring: terminal `closed` is applied via pm close
  // after the create, never via `pm create --status closed`.
  const createStatus = !p.status || p.status === "closed" ? "open" : p.status;
  const closing = closingArguments(p, p.status);
  const args = ["--path", pmRoot, "create", "--title", p.title, "--status", createStatus, "--json"];
  appendMutableItemArgs(args, p, false);
  if (createStatus !== "open") {
    // Like a closed row, one in a finished status of the project's own says that it was imported when it gives no reason.
    args.push(...(closing.reason.length === 0 && endOf(createStatus) === "closed" ? ["--close-reason", importCloseReason(createStatus, source)] : closing.reason));
  }
  if (tags.length > 0) args.push("--tags", tags.join(","));

  const day = ownEndDay(p);
  let r = await callPm(day === undefined ? args : [...args, "--completed-at", day], pmListMaxBuffer());
  // pm 2026.12.29 and older take the day on create only for the status `closed` and refuse before they write anything (unbraind/pm-cli#1931).
  const dayRefused = day !== undefined && r.status !== 0 && String(r.stderr).includes("--completed-at requires the create status");
  if (dayRefused) r = await callPm(args, pmListMaxBuffer());
  // Parse the id BEFORE any status check. `pm create` is a WRITE: by the time
  // spawnSync returns it may have ALREADY persisted the item, even if its
  // receipt then overran the buffer (status null). Asserting before the parse
  // would throw with the id still unread, stranding an orphan compensation
  // cannot identify. Node retains the FULL captured stdout for outputs under
  // one read chunk, and `pm create --json`'s flat receipt is always far under
  // that, so the id is recoverable here even when the buffer overran.
  // `pm create --json` emits a FLAT receipt — {id, status, changed_field_count}
  // — with no `item` wrapper (mutations return a flat receipt; only queries
  // such as `pm read`/`pm list` wrap, see upstream pm-cli#888). No `item`
  // fallback is kept: it would be dead code no real CLI can exercise, and the
  // sibling pm-github package shipped a silent production bug from trusting
  // exactly that wrapper — every closed import landed open because the id
  // never parsed.
  let id = "";
  try {
    const parsed = JSON.parse(r.stdout);
    id = typeof parsed?.id === "string" ? parsed.id : "";
  } catch {
    id = "";
  }
  if (r.status === null) {
    // The receipt overran the buffer (or the child was killed). The create may
    // have persisted an item, so a write that may have taken effect is never
    // abandoned un-identified: if the id was recovered, attempt to close the
    // orphan DIRECTLY (compensation's own status lookup would overrun under the
    // same cap and no-op, so the close is issued here) and INSPECT its result so
    // the thrown error reports the recovery close's ACTUAL outcome, never an
    // assumed one. The close is attempted exactly once — under a capped buffer
    // it fails identically every time, so retrying in a loop would only turn a
    // fast, actionable error into a slow one. Without the id, throw naming the
    // title for manual reconcile.
    //
    // GUARANTEE: the extension cannot make `pm create` atomic — it is a single
    // subprocess with no transaction the caller can join, so a window always
    // exists where the item is persisted and the caller does not yet know it.
    // What is guaranteed is that the window is always REPORTED WITH THE ID: the
    // recovery close's outcome is inspected and the thrown error names the id
    // and the real resulting state (closed, or still-open with the close's
    // failure cause), so the operator never stops looking for an open orphan.
    if (id) {
      const rc = await callPm(csvCloseArgs(pmRoot, id, "csv import create overran its receipt buffer; closing the orphaned created item", "The failed CSV create leaves no active orphan.", "Closing the identified created item after its receipt failed."), pmListMaxBuffer());
      const createCause = describePmNullStatus(r, "create");
      if (rc.status === 0) {
        throw new CommandError(
          `${createCause}. The create for row (title '${p.title}', id ${id}) may have persisted; the orphaned item ${id} was closed — retry the import.`,
        );
      }
      // The recovery close failed or returned no usable status: do NOT claim it
      // succeeded. Report the orphan as still open and carry the close's own
      // failure cause so the operator can close the item manually by id.
      throw new CommandError(
        `${createCause}. The create for row (title '${p.title}', id ${id}) may have persisted; the recovery close failed (${failureReason(rc, "close")}), so the orphaned item ${id} is still open and must be closed manually — retry the import.`,
      );
    }
    throw new CommandError(
      `${describePmNullStatus(r, "create")}. The create for row (title '${p.title}') produced no recoverable id, so any persisted item cannot be identified or rolled back — reconcile manually and retry.`,
    );
  }
  if (r.status !== 0) throw new Error(failureReason(r, "create"));
  if (!id) {
    throw new Error(
      `pm create succeeded for row (title '${p.title}', source status '${p.status}') but returned no id, so the source status cannot be applied and the created item cannot be identified or safely reconciled; it may have been left as an orphan — reconcile manually`,
    );
  }
  if (dayRefused) {
    // A transaction writes a row once, or a run that breaks off here could neither finish nor undo it safely.
    if (extraTags === undefined) await storeOwnEndDay(pmRoot, id, p.title, day);
    else console.error(`Item ${id} ('${p.title}') in ${pmRoot} has no completed_at: this version of pm takes the day of a new item only for the status closed. The row says ${day}; an update of the item can add it.`);
  }
  if (p.status === "closed") {
    const cr = await callPm([...csvCloseArgs(pmRoot, id, p.close_reason ?? importCloseReason("closed", source), "Persist the imported CSV row with source status closed.", "CSV fields imported; applying the source status closed."), ...closing.day], pmListMaxBuffer());
    // Deliberately NO assertPmOutputFit(cr, "close") here: a null close status
    // (receipt overrun or a signal kill) must route INTO the compensation branch
    // below rather than bypass it. The close may have persisted before its
    // receipt overran; the branch compensates and verifies the outcome either
    // way, and the id is already known so nothing is stranded.
    if (cr.status !== 0) {
      // (2) The close failed but the item is already persisted as open.
      // Compensate (close) the orphan so a verified cleanup leaves no open item
      // that a retry without --key-field could duplicate.
      // Compensation supplies explicit rollback outcome fields for strict closure.
      await compensateCreate(
        pmRoot,
        id,
        [],
        "csv import row failed; closing orphan created item",
      );
      const closeErr = cr.stderr?.trim() || cr.stdout?.trim() || "pm close failed";
      // Only a status of exactly `closed` is evidence that compensation worked.
      // `itemStatus` returns undefined when the lookup itself fails — non-zero
      // exit, malformed JSON, or an absent status field — and an unknown status
      // is NOT evidence of success. Treating it as such would report a possibly
      // still-open orphan as compensated, and a retry without --key-field would
      // then duplicate it: exactly the leak this branch exists to prevent.
      const compensatedStatus = await itemStatus(pmRoot, id);
      if (compensatedStatus !== "closed") {
        const state =
          compensatedStatus === undefined
            ? "could not be verified (the status lookup failed): the item may have been left OPEN"
            : `also failed: the item was created and left OPEN (status '${compensatedStatus}')`;
        throw new Error(
          `pm close failed for closed row (title '${p.title}', id ${id}) and compensation ${state} — retry or reconcile by id. ${closeErr}`,
        );
      }
      throw new Error(
        `pm close failed for closed row (title '${p.title}', id ${id}); the created open item was compensated (verified closed), so no open orphan remains. ${closeErr}`,
      );
    }
  }
  return id;
}

/**
 * Update an existing item in place. Every status except closed goes through
 * `pm update --status`. Closed is applied afterwards through `pm close --reason`,
 * because governance.require_close_reason forbids closing without a reason. Both
 * terminal statuses carry the reason of the row, or the factual import provenance
 * ({@link importCloseReason}), never an invented outcome. A row without a status
 * writes its reason and day only to an item that ended.
 *
 * pm refuses to close an item that already ended. An item that already has the
 * imported terminal status keeps it with its reason, and a canceled item is
 * reopened by the update before it is closed.
 *
 * GUARANTEE (and its limits): `pm update` and the terminal `pm close` are each
 * a single non-atomic subprocess, so either may have already taken effect when
 * its receipt then overruns the buffer or the child is killed (status null),
 * and a non-zero exit is likewise not proof nothing was written. The guarantee
 * here is that NO MUTATION IS LEFT UN-IDENTIFIED: every update/close failure
 * carries the item id and states explicitly that the mutation may already have
 * been applied, so the operator can verify and reconcile by id. The guarantee
 * is NOT that no mutation is left behind — an update has no inverse without the
 * prior field values. Atomic imports journal those values before calling this
 * helper and compensate from them; non-atomic imports report failures by id.
 */
async function upsertUpdate(
  pmRoot: string,
  id: string,
  p: ParsedRow,
  source?: string,
  extraTags?: string[],
  historyMessage?: string,
): Promise<void> {
  const args = ["--path", pmRoot, "update", id, "--title", p.title];
  appendMutableItemArgs(args, p, true);
  if (historyMessage) args.push("--message", historyMessage);
  // Preserve the csv-key tag (additive) and refresh the user tags.
  const addTags = [...p.tags];
  if (source) addTags.push(`${SOURCE_TAG_PREFIX}${encodeKeyTagValue(source)}`);
  if (extraTags && extraTags.length > 0) addTags.push(...extraTags);
  if (addTags.length > 0) args.push("--add-tags", addTags.join(","));
  const ends = endOf(p.status) !== undefined, asks = ends || (!p.status && (p.close_reason ?? p.completed_at) !== undefined);
  const before = asks ? await itemStatus(pmRoot, id) : undefined;
  if (asks && before === undefined) throw new Error(`the status of item ${id} could not be read; nothing was written for this row.`);
  const closes = p.status === "closed" && before !== "closed";
  const closing = closingArguments(p, p.status ?? before);
  if (closes) {
    // `update` cannot set a closed status, so `pm close` follows below.
    if (before === "canceled") args.push("--status", "open");
  } else {
    if (p.status && p.status !== "closed") args.push("--status", p.status);
    if (closing.reason.length > 0) args.push(...closing.reason);
    else if (p.status && ends && before !== p.status) args.push("--close-reason", importCloseReason(p.status, source));
    args.push(...closing.day);
  }

  const r = await callPm(args, pmListMaxBuffer());
  // `pm update` is a WRITE: a null status (receipt overrun or a signal kill)
  // means the mutation may already have been applied to the item, so the
  // failure must carry the item id and state that explicitly — matching the
  // create path. The guarantee is that no mutation is left un-IDENTIFIED, NOT
  // that no mutation is left behind: an update has no inverse without the prior
  // field values. The atomic coordinator journals those before calling this
  // helper; a non-atomic update only reports its failure by id.
  if (r.status === null) {
    throw new CommandError(
      `${describePmNullStatus(r, "update")}. The update for item ${id} may already have been applied — verify the item by id before retrying.`,
    );
  }
  if (r.status !== 0) {
    throw new Error(
      `pm update failed for item ${id} (${failureReason(r, "update")}); the mutation may already have been applied — verify the item by id before retrying.`,
    );
  }

  // Apply the closed status through the dedicated close command. The preceding
  // update has already been applied, so a failure here is reported with the id
  // and the explicit caveat that the terminal transition may already have taken
  // effect too — the close, like the update, is a single non-atomic subprocess.
  if (closes) {
    const reopened = before === "canceled" ? " It was canceled before and may be open now." : "";
    const cr = await callPm([...csvCloseArgs(pmRoot, id, p.close_reason ?? importCloseReason("closed", source), "Persist the imported CSV update with source status closed.", "CSV fields updated; applying the source status closed."), ...closing.day, ...(historyMessage ? ["--message", historyMessage.replace(/:apply$/, ":close")] : [])], pmListMaxBuffer());
    if (cr.status === null) {
      throw new CommandError(
        `${describePmNullStatus(cr, "close")}. The update for item ${id} was applied, but the close may already have been applied too — verify the item by id before retrying.${reopened}`,
      );
    }
    if (cr.status !== 0) {
      throw new Error(
        `pm close failed for item ${id} (${failureReason(cr, "close")}); the update was applied and the close may already have been applied — verify the item by id before retrying.${reopened}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Shared validate core — parses a CSV and reports structural/data issues
// WITHOUT importing. Used by the `csv validate` command.
// ---------------------------------------------------------------------------

interface CsvValidateOptions {
  delimiter: string;
  fieldMap: Record<string, string>;
  encoding?: SupportedEncoding;
  autoMap?: boolean;
  /** The CSV file has no header row; map columns positionally to POSITIONAL_COLUMNS. */
  skipHeaders?: boolean;
}

interface CsvValidateReport {
  ok: boolean;
  rowCount: number;
  detectedColumns: string[];
  mappedColumns: string[];
  hasTitleColumn: boolean;
  duplicateMappedColumns: string[];
  rowsMissingTitle: number;
  rowsWithUnknownStatus: number;
  rowsWithNonIntegerPriority: number;
  rowsWithOutOfRangePriority: number;
  rowsWithUnreadableCompletedAt: number;
  autoMappings: AutoFieldMapping[];
  /** Helpful warnings about unknown --map targets or missing source headers. */
  fieldMapWarnings: string[];
  issues: string[];
}

/**
 * Parse a CSV and report data-quality issues without writing anything.
 * Pure function over file contents — exposed for unit testing via the
 * lower-level {@link validateParsedCSV} helper below.
 */
function validateCSV(filePath: string, opts: CsvValidateOptions): CsvValidateReport {
  const { headers: rawHeaders, dataRows } = readCSVFile(
    filePath,
    opts.delimiter,
    opts.encoding ?? "utf-8",
    opts.skipHeaders ?? false,
  );
  const mapResolution = resolveImportFieldMap(rawHeaders, opts.fieldMap, opts.autoMap ?? false);
  const report = validateParsedCSV(rawHeaders, dataRows, mapResolution.fieldMap);
  report.autoMappings = mapResolution.autoMappings;
  report.fieldMapWarnings = [
    ...validateFieldMapTargets(opts.fieldMap),
    ...checkMapSourcesPresent(rawHeaders, opts.fieldMap),
  ];
  return report;
}

/**
 * Core validation logic over already-parsed headers + rows. Pure and
 * side-effect-free so it can be unit tested directly.
 */
function validateParsedCSV(
  rawHeaders: string[],
  dataRows: string[][],
  fieldMap: Record<string, string>,
  statusKnown: (status: string) => boolean = status => KNOWN_STATUSES.has(status) || normalizePinnedStatus(status) !== undefined,
): CsvValidateReport {
  const mappedColumns = applyFieldMap(rawHeaders, fieldMap);
  const hasTitleColumn = mappedColumns.includes("title");
  const issues: string[] = [];

  let rowsMissingTitle = 0;
  let rowsWithUnknownStatus = 0;
  let rowsWithNonIntegerPriority = 0;
  let rowsWithOutOfRangePriority = 0;
  let rowsWithUnreadableCompletedAt = 0;
  const seenColumns = new Set<string>();
  const duplicateMappedColumns: string[] = [];
  for (const col of mappedColumns) {
    if (seenColumns.has(col) && !duplicateMappedColumns.includes(col)) duplicateMappedColumns.push(col);
    seenColumns.add(col);
  }

  const titleIdx = mappedColumns.indexOf("title");
  const statusIdx = mappedColumns.indexOf("status");
  const priorityIdx = mappedColumns.indexOf("priority");
  const completedIdx = mappedColumns.indexOf("completed_at");

  for (const row of dataRows) {
    if (hasTitleColumn) {
      const title = (row[titleIdx] ?? "").trim();
      if (!title) rowsMissingTitle++;
    }
    if (statusIdx >= 0) {
      const status = (row[statusIdx] ?? "").trim().toLowerCase();
      if (status && !statusKnown(status)) rowsWithUnknownStatus++;
    }
    if (priorityIdx >= 0) {
      const priority = (row[priorityIdx] ?? "").trim();
      if (priority && !/^-?\d+$/.test(priority)) {
        rowsWithNonIntegerPriority++;
      } else if (priority) {
        const n = Number(priority);
        if (n < 0 || n > 4) rowsWithOutOfRangePriority++;
      }
    }
    const completed = (row[completedIdx] ?? "").trim();
    if (!["", "-"].includes(completed) && !isCompletionDay(completed)) rowsWithUnreadableCompletedAt++;
  }

  if (rawHeaders.length === 0) {
    issues.push("CSV is empty (no header row).");
  }
  if (!hasTitleColumn) {
    issues.push(
      `Missing required 'title' column (after --map). Detected: ${mappedColumns.join(", ") || "(none)"}`,
    );
  }
  if (duplicateMappedColumns.length > 0) {
    issues.push(`Duplicate mapped column(s): ${duplicateMappedColumns.join(", ")}. Use --map/--columns so each pm field appears once.`);
  }
  if (rowsMissingTitle > 0) {
    issues.push(`${rowsMissingTitle} row(s) have an empty title and would be skipped.`);
  }
  if (rowsWithUnknownStatus > 0) {
    issues.push(`${rowsWithUnknownStatus} row(s) have an unrecognized status (would fall back to 'open').`);
  }
  if (rowsWithNonIntegerPriority > 0) {
    issues.push(`${rowsWithNonIntegerPriority} row(s) have a non-integer priority (would be ignored).`);
  }
  if (rowsWithOutOfRangePriority > 0) {
    issues.push(`${rowsWithOutOfRangePriority} row(s) have a priority outside pm's 0-4 range (pm may reject them).`);
  }
  if (rowsWithUnreadableCompletedAt > 0) {
    issues.push(`${rowsWithUnreadableCompletedAt} row(s) have a completed_at that is no date (closed ones would not be imported).`);
  }

  // Only a missing title column (or empty file) is a structural problem.
  const ok = hasTitleColumn && rawHeaders.length > 0;

  return {
    ok,
    rowCount: dataRows.length,
    detectedColumns: rawHeaders,
    mappedColumns,
    hasTitleColumn,
    duplicateMappedColumns,
    rowsMissingTitle,
    rowsWithUnknownStatus,
    rowsWithNonIntegerPriority,
    rowsWithOutOfRangePriority,
    rowsWithUnreadableCompletedAt,
    autoMappings: [],
    fieldMapWarnings: [],
    issues,
  };
}

/**
 * Flatten a validation report into the issues strict mode refuses to import on.
 *
 * Strict mode treats several conditions as blocking that a normal import merely
 * counts: duplicate mapped columns, and rows missing a title or carrying an
 * unknown status or a non-integer / out-of-range priority. Each becomes one
 * human-readable line, with counts rather than row numbers.
 *
 * @param report - Report produced by validating the CSV.
 * @returns One string per blocking condition; empty when strict mode would let
 *          the import proceed.
 */
function strictValidationIssues(report: CsvValidateReport): string[] {
  const issues: string[] = [];
  if (!report.ok) issues.push(...report.issues);
  if (report.duplicateMappedColumns.length > 0) issues.push(`duplicate mapped columns: ${report.duplicateMappedColumns.join(", ")}`);
  if (report.rowsMissingTitle > 0) issues.push(`${report.rowsMissingTitle} row(s) missing title`);
  if (report.rowsWithUnknownStatus > 0) issues.push(`${report.rowsWithUnknownStatus} row(s) with unknown status`);
  if (report.rowsWithNonIntegerPriority > 0) issues.push(`${report.rowsWithNonIntegerPriority} row(s) with non-integer priority`);
  if (report.rowsWithOutOfRangePriority > 0) issues.push(`${report.rowsWithOutOfRangePriority} row(s) with out-of-range priority`);
  if (report.rowsWithUnreadableCompletedAt > 0) issues.push(`${report.rowsWithUnreadableCompletedAt} row(s) with a completed_at that is no date`);
  return [...new Set(issues)];
}

/**
 * Validate a CSV and abort the import before anything is written.
 *
 * The ordering is the point: this runs to completion before the first item is
 * created, so a strict import either creates every row or none. Failing halfway
 * would leave a tracker holding part of a file the caller believed was rejected.
 *
 * @param filePath - CSV file to validate.
 * @param opts - Validation options, including the column mapping.
 * @returns The validation report, when strict mode finds nothing blocking.
 * @throws CommandError listing every blocking issue, exiting with the usage code.
 */
function assertStrictImportReady(filePath: string, opts: CsvValidateOptions): CsvValidateReport {
  // The check reads the source to its end, so the import would wait for ever at a pipe, or find nothing in it.
  if (!statSync(filePath).isFile()) {
    throw new CommandError(`--strict needs a regular file, because it reads the source twice, and ${filePath} is none. Save other input, such as a pipe, to a file and import that.`, EXIT_CODE.USAGE);
  }
  const report = validateCSV(filePath, opts);
  const strictIssues = strictValidationIssues(report);
  if (strictIssues.length > 0) {
    throw new CommandError(
      `CSV strict validation failed; import aborted before any items were created:\n` +
        strictIssues.map((issue) => `  - ${issue}`).join("\n"),
      EXIT_CODE.USAGE,
    );
  }
  return report;
}

/** Parsed import flags shared by the command and importer capability. */
interface CsvImportInvocation {
  options: CsvImportOptions;
  strict: boolean;
}

/** Parse one host option record into the canonical CSV import contract. */
function parseCsvImportInvocation(
  rawOptions: Record<string, unknown>,
  dryRun: boolean,
): CsvImportInvocation {
  const admitted = readBoolOption(rawOptions, "admission");
  if (admitted && ["status", "type", "priority"].some(key => rawOptions[key] !== undefined && (typeof rawOptions[key] !== "string" || !rawOptions[key].trim()))) {
    throw new AdmissionRefusal("csv_admission_options", "Supply nonempty configured status/type and integer priority filter values for admitted imports.");
  }
  const filter = parseImportFilter(rawOptions["status"] as string | undefined, rawOptions["type"] as string | undefined, rawOptions["priority"] as string | undefined);
  if (admitted && rawOptions["status"] !== undefined) filter!.status = rawOptions["status"] as string;
  return {
    strict: readBoolOption(rawOptions, "strict"),
    options: {
      delimiter: resolveDelimiter(rawOptions["delimiter"] as string | undefined),
      dryRun,
      fieldMap: parseFieldMap(rawOptions["map"] as string | string[] | undefined),
      autoMap: readBoolOption(rawOptions, "auto-map", "autoMap"),
      keyField: ((rawOptions["key"] as string | undefined) ?? "").trim().toLowerCase() || undefined,
      encoding: resolveEncoding(rawOptions["encoding"] as string | undefined),
      source: ((rawOptions["source"] as string | undefined) ?? "").trim() || undefined,
      filter,
      skipHeaders: readBoolOption(rawOptions, "skip-headers", "skipHeaders"),
      stream: readBoolOption(rawOptions, "stream"),
      atomic: readBoolOption(rawOptions, "atomic"),
      admission: admitted ? {} : undefined,
    },
  };
}

/** Validate strict input, then execute one fully parsed import invocation. */
function executeCsvImport(
  pmRoot: string,
  filePath: string,
  invocation: CsvImportInvocation,
  commitTransaction: CsvImportOptions["commitTransaction"],
  atomicAuthor: string | undefined,
): Promise<ImportResult> {
  if (invocation.strict && invocation.options.admission === undefined) {
    assertStrictImportReady(filePath, {
      delimiter: invocation.options.delimiter,
      fieldMap: invocation.options.fieldMap,
      encoding: invocation.options.encoding,
      autoMap: invocation.options.autoMap,
      skipHeaders: invocation.options.skipHeaders,
    });
  }
  return importCSV(pmRoot, filePath, {
    ...invocation.options,
    commitTransaction,
    atomicAuthor,
  });
}

/** Log an import's selected engine and execute it through the shared host path. */
function executeLoggedCsvImport(
  label: string,
  pmRoot: string,
  filePath: string,
  invocation: CsvImportInvocation,
  commitTransaction: CsvImportOptions["commitTransaction"],
  atomicAuthor: string | undefined,
): Promise<ImportResult> {
  console.error(`${label} ${filePath}${invocation.options.stream ? " (streaming)" : ""}${invocation.options.atomic ? " (atomic)" : ""}`);
  return executeCsvImport(pmRoot, filePath, invocation, commitTransaction, atomicAuthor);
}

// ---------------------------------------------------------------------------
// Extension
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Shared export core (used by the `csv export` command and the csv-export
// exporter) — keeps a single code path for filtering, column selection and
// serialization.
// ---------------------------------------------------------------------------

interface CsvExportOptions {
  statusFilter?: string;
  typeFilter?: string;
  delimiter: string;
  /**
   * Ordered columns to emit. Built-in columns are keys of {@link PmItem};
   * discovered custom fields (see {@link discoverCustomFields}) are arbitrary
   * string keys read straight off the item JSON, hence the widened type.
   */
  columns: string[];
  /**
   * Optional column-header → item-property remap, used when a discovered custom
   * field's display key differs from the metadata key its value is stored under.
   * Columns absent from the map are read by their own name.
   */
  columnSource?: Record<string, string>;
  /** Omit the header row. */
  noHeader?: boolean;
  /** Use CRLF line endings (RFC-4180 / Excel-friendly). */
  crlf?: boolean;
  /** Excel-friendly output: forces CRLF and prepends a UTF-8 BOM. */
  excel?: boolean;
}

/** Fully prepared export data shared by command and exporter presentation. */
interface PreparedCsvExport {
  outputPath: string | undefined;
  csvText: string;
  count: number;
  eol: "\n" | "\r\n";
}

/**
 * A custom (workspace-registered) item field discovered from the runtime
 * schema. `key` is the human-facing column name; `metadataKey` is the property
 * name the value is stored under on the item JSON (usually identical).
 */
interface DiscoveredField {
  key: string;
  metadataKey: string;
}

/**
 * Discover custom export columns through the host's hydrated runtime registry.
 * SDK normalization, ordering and file-backed overrides match the host schema;
 * optional discovery still yields no extra columns when settings cannot load.
 */
async function discoverCustomFields(pmRoot: string): Promise<DiscoveredField[]> {
  const { settings } = await readSettingsWithMetadata(pmRoot);
  const builtin = new Set<string>(EXPORT_COLUMNS);
  return resolveRuntimeFieldRegistry(settings.schema).definitions
    .filter(field => !builtin.has(field.key))
    .map(field => ({ key: field.key, metadataKey: field.metadata_key }));
}

// Parse a `--columns id,title,status` spec into a validated, ordered subset of
// the export columns. Unknown column names throw a USAGE error; an empty/absent
// spec falls back to the full default column set. `extraValid` lets discovered
// custom-field keys be selected explicitly via --columns alongside --all-fields.
/**
 * Resolve a `--columns` spec into the ordered export column list.
 *
 * An absent or blank spec selects the full built-in set; otherwise the caller's
 * order is preserved exactly, since column order is what the spec is for.
 * Unknown names fail loudly rather than being dropped, because silently
 * omitting a requested column produces a CSV that looks complete and is not.
 *
 * @param spec - Comma-separated column names; blank or absent selects the default set.
 * @param extraValid - Additional accepted names, used for discovered custom fields.
 * @returns The requested columns in the order given, or a copy of the default set.
 * @throws CommandError naming every unrecognised column and listing the valid ones.
 */
function selectExportColumns(
  spec: string | undefined,
  extraValid: ReadonlyArray<string> = [],
): string[] {
  if (!spec || !spec.trim()) return [...EXPORT_COLUMNS];
  const requested = spec.split(",").map((s) => s.trim()).filter(Boolean);
  const valid = new Set<string>([...(EXPORT_COLUMNS as string[]), ...extraValid]);
  const unknown = requested.filter((c) => !valid.has(c));
  if (unknown.length > 0) {
    const validList = [...EXPORT_COLUMNS, ...extraValid].join(", ");
    throw new CommandError(
      `Unknown export column(s): ${unknown.join(", ")}. Valid: ${validList}`,
      EXIT_CODE.USAGE,
    );
  }
  return requested;
}

/**
 * Resolve the effective export column list (and the column→property remap for
 * custom fields) shared by `csv export` and the `csv-export` exporter.
 *
 * - With no `--columns` and no discovery, returns the default built-in set.
 * - With `discover` set, appends every discovered custom field key not already
 *   present (default column set otherwise unchanged — strictly additive).
 * - With `--columns`, the explicit, ordered selection wins; discovered custom
 *   field keys become selectable names too.
 */
async function resolveExportColumns(
  pmRoot: string,
  columnsSpec: string | undefined,
  discover: boolean,
): Promise<{ columns: string[]; columnSource: Record<string, string> }> {
  const discovered = discover ? await discoverCustomFields(pmRoot) : [];
  const columnSource = Object.create(null) as Record<string, string>;
  for (const f of discovered) {
    if (f.key !== f.metadataKey) columnSource[f.key] = f.metadataKey;
  }

  if (columnsSpec && columnsSpec.trim()) {
    const columns = selectExportColumns(columnsSpec, discovered.map((f) => f.key));
    return { columns, columnSource };
  }

  const columns = [...EXPORT_COLUMNS] as string[];
  for (const f of discovered) {
    // Discovery excludes built-ins and de-duplicates by key, so every result is
    // additive by construction.
    columns.push(f.key);
  }
  return { columns, columnSource };
}

/**
 * Read every item from a tracker and render the CSV export body.
 *
 * Shells out to canonical `pm list --all --json --include-body` with an explicit
 * `maxBuffer`, because a stdout overrun kills the child with a null status and
 * an EMPTY stderr — which would otherwise surface as an unexplained
 * "pm list --all failed" rather than as the size problem it is.
 *
 * Status and type filters are applied after the read, not pushed into the
 * query. Each item's `csv_source` is then derived from its internal source tag
 * via {@link decodeKeyTagValue}, so a re-export carries the provenance of the
 * file the row originally came from.
 *
 * The envelope's completeness receipt is verified by
 * {@link assertListAllComplete} before any row is rendered: a truncated,
 * paged, partially-read or field-omitted answer refuses instead of exporting a
 * silent subset (the 2026.8.14 truncated-default regression shipped a 10-row
 * export of a 682-item workspace as success).
 *
 * @param pmRoot - Tracker root to export.
 * @param opts - Column selection, per-column property remap, and status/type filters.
 * @param spawn - Injectable shell-out seam (tests substitute a canned real
 *                envelope); defaults to the real `spawnPm`.
 * @returns The rendered CSV text, the exported row count, and the line ending used.
 * @throws CommandError when the pm read fails or the answer is incomplete,
 *         naming the buffer overrun or the tripped completeness signal.
 */
function buildCsvExport(
  pmRoot: string,
  opts: CsvExportOptions,
  spawn: PmSpawn = spawnPm,
): { csvText: string; count: number; eol: "\n" | "\r\n" } {
  const result = spawn(
    completeListArgs(pmRoot),
    { encoding: "utf-8", maxBuffer: pmListMaxBuffer() },
  );
  // A stdout overrun kills the child with status null and EMPTY stderr, so name
  // the real cause instead of reporting an unexplained "pm list --all failed".
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code;
    throw new CommandError(
      code === "ENOBUFS"
        ? `pm list --all output exceeded the ${pmListMaxBuffer()} byte read buffer; raise the PM_LIST_MAX_BUFFER env var. --status and --type do not help: they filter the list after it is read.`
        : `pm list --all failed: ${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    throw new CommandError(result.stderr || "pm list --all failed");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout) as unknown;
  } catch (err) {
    throw new CommandError(`Could not parse \`pm list --all --json\` output: ${errorMessage(err)}`);
  }
  let items = assertListAllComplete(parsed);
  if (opts.statusFilter) items = items.filter((i) => i.status === opts.statusFilter);
  if (opts.typeFilter) items = items.filter((i) => i.type === opts.typeFilter);

  // Surface provenance: derive csv_source from the internal csv-source: tag.
  for (const item of items) {
    const sourceTag = (item.tags ?? []).find((t) => t.startsWith(SOURCE_TAG_PREFIX));
    if (sourceTag) item.csv_source = decodeKeyTagValue(sourceTag.slice(SOURCE_TAG_PREFIX.length));
  }

  const dataRows = items.map((item) =>
    opts.columns.map((col) => {
      // Not a stored field. A custom field can still store its values under this name and has a column of its own.
      if (col === "blockers") return blockersOf(item).join(",");
      const prop = opts.columnSource && Object.hasOwn(opts.columnSource, col) ? opts.columnSource[col] : col;
      if (prop === "completed_at") return completionDayOf(item);
      const val = Object.hasOwn(item, prop) ? (item as unknown as Record<string, unknown>)[prop] : undefined;
      if (val === undefined || val === null) return "";
      if (Array.isArray(val)) {
        // Strip internal provenance tags (csv-key / csv-source) so a round-trip
        // export stays clean.
        const visible = (val as unknown[]).filter(
          (t) =>
            typeof t === "string" &&
            !t.startsWith(KEY_TAG_PREFIX) &&
            !t.startsWith(SOURCE_TAG_PREFIX) &&
            !t.startsWith(TX_TAG_PREFIX) &&
            !t.startsWith(TX_ROW_TAG_PREFIX),
        ) as string[];
        return stringifyTags(visible);
      }
      return String(val);
    }),
  );

  const allRows = opts.noHeader ? dataRows : [opts.columns.map(String), ...dataRows];
  // --excel implies CRLF (and a UTF-8 BOM prefix, added below).
  const eol: "\n" | "\r\n" = opts.crlf || opts.excel ? "\r\n" : "\n";
  let csvText = serializeCSV(allRows, { delimiter: opts.delimiter, eol });
  if (opts.excel) csvText = "﻿" + csvText;
  return {
    csvText,
    count: items.length,
    eol,
  };
}

/** Parse export flags and render the tracker through the shared export core. */
async function prepareCsvExport(
  pmRoot: string,
  rawOptions: Record<string, unknown>,
): Promise<PreparedCsvExport> {
  const delimiter = resolveDelimiter(rawOptions["delimiter"] as string | undefined);
  const discover = readBoolOption(rawOptions, "all-fields", "allFields", "discover-fields", "discoverFields");
  const { columns, columnSource } = await resolveExportColumns(
    pmRoot,
    rawOptions["columns"] as string | undefined,
    discover,
  );
  return {
    outputPath: rawOptions["output"] as string | undefined,
    ...buildCsvExport(pmRoot, {
      statusFilter: rawOptions["status"] as string | undefined,
      typeFilter: rawOptions["type"] as string | undefined,
      delimiter,
      columns,
      columnSource,
      noHeader: readNoHeaderOption(rawOptions),
      crlf: readBoolOption(rawOptions, "crlf"),
      excel: readBoolOption(rawOptions, "excel"),
    }),
  };
}

export default {
  name: "pm-csv",
  version: "2027.1.1",

  activate(host: ExtensionApi) {
    const api = withRunningClient(host);
    registerTableSchemaCommands(api);
    registerJoinCommands(api);
    registerAdmissionCommand(api);
    // -----------------------------------------------------------------------
    // Schema: register an optional `csv_source` provenance field so imported
    // items can record where they came from (set via `pm csv import --source`).
    // The declared pm host floor guarantees this SDK surface. Registration is
    // deliberately fail-closed: silently omitting provenance would make a
    // successfully activated package weaker than its manifest contract.
    // -----------------------------------------------------------------------
    api.registerItemFields([
      { name: "csv_source", type: "string", optional: true },
    ]);

    api.registerCommand({
      name: "csv bundle",
      description: "Import with portable cell lineage and a minimal rejected-row retry CSV (maximum 1000 rows).",
      arguments: [{ name: "file", required: true, description: "UTF-8 CSV input" }],
      flags: [
        { long: "--output", value_name: "directory", description: "New private bundle directory" },
        { long: "--columns", value_name: "fields", description: "Explicit permitted import and diagnostic fields, including title" },
        { long: "--map", value_name: "mapping", description: "Source=target pairs, for example Summary=title" },
      ],
      async run(ctx) {
        const output = ctx.options["output"] as string | undefined;
        const columns = ctx.options["columns"] as string | undefined;
        if (!output || !columns || !ctx.args[0]) throw new LineageRefusal("csv_lineage_invalid", "Provide input.csv --output new-bundle --columns title,priority; only explicitly selected fields can be imported or exported.");
        let table: string[][];
        try {
          table = parseCSV(stripBOM(decodeText(readFileSync(ctx.args[0]))));
          mkdirSync(output, { mode: 0o700 });
        } catch {
          throw new LineageRefusal("csv_bundle_io", "Provide readable UTF-8 input and a new writable output directory; existing bundles are preserved.");
        }
        let fieldMap: Record<string, LineageField>;
        try {
          const parsed = parseFieldMap(ctx.options["map"] as string | undefined);
          fieldMap = Object.fromEntries(Object.entries(parsed).map(([header, field]) => [
            table[0]?.find(source => source.trim().toLowerCase() === header) ?? header, field as LineageField,
          ]));
        } catch {
          throw new LineageRefusal("csv_lineage_invalid", "Use --map Source=title,Rank=priority; map only permitted fields.");
        }
        const bundle = await importLineage(ctx.pm_root, table, {
          columns: columns.split(",").map(field => field.trim()) as LineageField[],
          fieldMap,
          author: await invocationAuthor(ctx),
        });
        writeLineageBundle(output, bundle);
        return bundle.receipt;
      },
    });
    api.registerCommand({
      name: "csv checkout",
      description: "Export a conflict-aware CSV edit session and immutable baseline JSON (maximum 1000 items).",
      flags: [
        { long: "--output", value_name: "file", description: "New CSV filename; baseline uses <file>.session.json" },
        { long: "--ids", value_name: "ids", description: "Comma-separated distinct canonical item IDs; aliases refuse (default: complete tracker)" },
      ],
      async run(ctx) {
        const output = ctx.options["output"] as string | undefined;
        if (!output) throw new EditRefusal("csv_edit_invalid", "Provide --output items.csv; retain items.csv.session.json alongside the CSV.");
        const selection = ctx.options["ids"] as string | undefined;
        const ids = selection ? selection.split(",").map(id => id.trim())
          : parseCSV(buildCsvExport(ctx.pm_root, { delimiter: ",", columns: ["id"] }).csvText).slice(1).map(row => row[0]);
        const { session, table } = await exportEditSession(ctx.pm_root, ids);
        // Exclusive creation prevents accidental replacement of an earlier edit session.
        try {
          writeFileSync(`${output}.session.json`, JSON.stringify(session), { encoding: "utf8", flag: "wx", mode: 0o600 });
          writeFileSync(output, serializeCSV(table, ",") + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
        } catch (error) {
          const refusal = new EditRefusal("csv_edit_invalid", "Use new writable checkout filenames. Existing files were preserved; an incomplete new baseline may remain if CSV creation failed.");
          refusal.cause = error;
          throw refusal;
        }
        return { exported: session.rows.length, session: session.digest };
      },
    });
    api.registerCommand({
      name: "csv apply",
      description: "Apply an edited checkout as a three-way patch; conflicts refuse before application.",
      arguments: [{ name: "file", required: true, description: "Edited checkout CSV" }],
      flags: [
        { long: "--session", value_name: "file", description: "Baseline JSON (default: <file>.session.json)" },
        { long: "--dry-run", description: "Read-only conflict check and compact patch counts" },
      ],
      async run(ctx) {
        const file = ctx.args[0];
        if (!file) throw new EditRefusal("csv_edit_invalid", "Provide the edited CSV filename.");
        const baseline = (ctx.options["session"] as string | undefined) ?? `${file}.session.json`;
        let session: unknown;
        let text: string;
        try {
          session = JSON.parse(readFileSync(baseline, "utf8")) as unknown;
          text = stripBOM(decodeText(readFileSync(file)));
        } catch (error) {
          const refusal = new EditRefusal("csv_session_invalid", error instanceof EncodingError
            ? "Save the edited CSV as UTF-8 (in Excel: \"CSV UTF-8\") and run the command again; nothing was changed."
            : "Provide a readable CSV and the unchanged checkout session JSON.");
          refusal.cause = error;
          throw refusal;
        }
        return { ...await applyEditSession(ctx.pm_root, session, parseCSV(text), {
          author: await invocationAuthor(ctx),
          dryRun: readBoolOption(ctx.options, "dry-run", "dryRun"),
        }) };
      },
    });

    // -----------------------------------------------------------------------
    // Command: pm csv import <file>
    // -----------------------------------------------------------------------
    const csvImport = {
      name: "csv import",
      description:
        "Import pm items from a CSV file with full RFC-4180 parsing (quoted fields, " +
        "embedded newlines, escaped quotes, BOM, CRLF). Expected columns: title, type, " +
        "status, priority, tags, deadline, body, parent, assignee, sprint, release, " +
        "blocked_by, description, close_reason, completed_at. Only 'title' is required. Use --map to remap arbitrary headers, " +
        "--auto-map to infer common aliases (e.g. summary->title), " +
        "--key for idempotent re-import (upsert), --encoding for non-UTF-8 files, " +
        "--source to record import provenance in the csv_source field, and " +
        "--status/--type/--priority to import only matching rows (others are skipped). " +
        "Keyed updates preserve absent columns and empty cells; nonempty cells set supported fields. " +
        "Use none/null to clear parent/assignee/sprint/release/blocked_by; tags are additive and dependency edges are preserved. " +
        "Custom fields are export-only. Creates suppress implicit focus and planning defaults. " +
        "Use --strict to fail before writing when row-level data issues are present.",
      arguments: [{ name: "file", required: true, description: "CSV file to import" }],
      intent: "import items from a CSV file into pm",
      examples: [
        "pm csv import tasks.csv",
        "pm csv import backlog.csv --delimiter ';'",
        "pm csv import data.tsv --delimiter tab",
        "pm csv import jira.csv --auto-map",
        "pm csv import jira.csv --map 'Summary=title,Owner=tags'",
        "pm csv import items.csv --key title   # idempotent re-import (no duplicates)",
        "pm csv import legacy.csv --encoding latin1",
        "pm csv import sprint12.csv --source 'jira-export-2026-06'",
        "pm csv import tasks.csv --status open          # import only open rows",
        "pm csv import tasks.csv --type Feature --priority 1",
        "pm csv import tasks.csv --strict",
        "pm csv import items.csv --dry-run",
        "pm csv import headerless.csv --skip-headers   # no header row, positional columns",
        "pm csv import big.csv --stream   # stream large files without loading into memory",
        "pm csv import tasks.csv --atomic # SDK-coordinated, crash-recoverable import",
      ],
      flags: [
        { long: "--delimiter", value_name: "char", description: "Field delimiter, or alias tab|comma|semicolon|pipe (default: ,)" },
        { long: "--map", value_name: "col=field", description: "Remap a CSV header to a pm field (repeatable, comma-joined). e.g. --map 'Summary=title'" },
        { long: "--auto-map", description: "Auto-map common third-party headers (e.g. summary->title, owner->assignee) when unambiguous" },
        { long: "--key", value_name: "field", description: "Dedup key column: re-import updates the matching item instead of creating a duplicate" },
        { long: "--encoding", value_name: "enc", description: "Source file encoding: utf-8 (default) | utf16le | latin1" },
        { long: "--source", value_name: "label", description: "Record an import-provenance label in the csv_source field of created/updated items" },
        { long: "--status", value_name: "filter", description: "Import only rows whose (normalized) status matches: open | in_progress | blocked | closed | canceled | draft" },
        { long: "--type", value_name: "type", description: "Import only rows whose type matches (case-insensitive)" },
        { long: "--priority", value_name: "n", description: "Import only rows whose integer priority equals this value" },
        { long: "--strict", description: "Abort before writing if validation finds missing titles, unknown statuses, bad priorities, or duplicate mapped columns" },
        { long: "--dry-run", description: "Preview without writing" },
        { long: "--skip-headers", description: "The CSV file has no header row; map columns positionally to the standard import order (title, type, status, priority, tags, deadline, body, parent, assignee, sprint, release, blocked_by)" },
        { long: "--stream", description: "Stream the file row-by-row instead of loading it fully into memory (recommended for large CSV files)" },
        { long: "--admission", description: "Require a full bounded validation pass and the declared atomic materialization budgets; requires --atomic" },
        { long: "--atomic", description: "Use one SDK-coordinated, crash-recoverable transaction. On failure, attempt best-effort create compensation; pre-existing updates restore captured prior values unless a conflict prevents safe compensation. Inspect and reconcile any marked orphan before retrying. Incompatible with --stream" },
      ],
      async run(ctx) {
        const filePath = ctx.args[0] as string | undefined;
        if (!filePath) {
          throw new CommandError(
            "Usage: pm csv import <file> [--delimiter <char>] [--map col=field] [--auto-map] [--key field] [--encoding enc] [--source label] [--status s] [--type t] [--priority n] [--dry-run]",
            EXIT_CODE.USAGE,
          );
        }

        const dryRun = readBoolOption(ctx.options, "dry-run", "dryRun");
        const invocation = await withStatuses(ctx.pm_root, async () => parseCsvImportInvocation(ctx.options, dryRun));
        const absolutePath = resolve(filePath);

        let res: ImportResult;
        try {
          res = await withStatuses(ctx.pm_root, async () => executeLoggedCsvImport(
            "Reading CSV from:",
            ctx.pm_root,
            absolutePath,
            invocation,
            // Use the host-bound coordinator so a copied extension never
            // resolves a second CLI/SDK through its own module tree.
            ctx.sdk?.commitWorkspaceTransaction,
            invocation.options.atomic ? await invocationAuthor(ctx) : undefined,
          ));
        } catch (err: unknown) {
          if (err instanceof CommandError || err instanceof AdmissionRefusal) throw err;
          const msg = errorMessage(err);
          const exitCode = /ENOENT|no such file/i.test(msg) ? EXIT_CODE.NOT_FOUND : EXIT_CODE.GENERIC_FAILURE;
          throw new CommandError(`Failed to import: ${msg}`, exitCode);
        }

        const filterNote = res.filtered > 0 ? ` (${res.filtered} filtered out)` : "";
        const autoMapped = autoMappingsToRecord(res.autoMappings);
        if (res.autoMappings.length > 0) {
          console.error(`Auto-mapped columns: ${formatAutoMappings(res.autoMappings)}.`);
        }

        if (dryRun) {
          console.error(
            `[dry-run] Would create ${res.imported}, update ${res.updated}, skip ${res.skipped}${filterNote}.`,
          );
          return {
            dryRun: true,
            wouldCreate: res.imported,
            wouldUpdate: res.updated,
            wouldSkip: res.skipped,
            filtered: res.filtered,
            previews: res.previews,
            autoMapped,
            fieldMapWarnings: res.fieldMapWarnings,
          };
        }

        if (res.errors.length > 0) {
          throw new CommandError(
            `Import completed with ${res.errors.length} row error(s): ` +
              `imported ${res.imported}, updated ${res.updated}, skipped ${res.skipped}${filterNote}.\n` +
              res.errors.join("\n"),
          );
        }

        console.error(
          `Imported ${res.imported}, updated ${res.updated}, skipped ${res.skipped}${filterNote}.`,
        );
        return {
          imported: res.imported,
          updated: res.updated,
          skipped: res.skipped,
          filtered: res.filtered,
          errors: res.errors,
          autoMapped,
          fieldMapWarnings: res.fieldMapWarnings,
          relationsLeftOut: res.relationsLeftOut,
        };
      },
    } satisfies CommandDefinition;
    api.registerCommand(csvImport);

    // -----------------------------------------------------------------------
    // Command: pm csv validate <file>
    // -----------------------------------------------------------------------
    api.registerCommand({
      name: "csv validate",
      description:
        "Validate a CSV without importing it. Reports row count, detected/mapped " +
        "columns, rows missing a title, rows with unrecognized status, rows with a " +
        "non-integer priority, and whether the required 'title' column is present " +
        "(after --map). Exits non-zero on structural problems (missing title column). " +
        "Honors --delimiter, --map, --auto-map, --encoding; supports --json.",
      intent: "validate a CSV file without importing",
      examples: [
        "pm csv validate tasks.csv",
        "pm csv validate jira.csv --map 'Summary=title'",
        "pm csv validate jira.csv --auto-map",
        "pm csv validate data.tsv --delimiter tab --json",
        "pm csv validate headerless.csv --skip-headers",
      ],
      flags: [
        { long: "--delimiter", value_name: "char", description: "Field delimiter, or alias tab|comma|semicolon|pipe (default: ,)" },
        { long: "--map", value_name: "col=field", description: "Remap a CSV header to a pm field (repeatable, comma-joined) before validating" },
        { long: "--auto-map", description: "Auto-map common third-party headers (e.g. summary->title) when unambiguous" },
        { long: "--encoding", value_name: "enc", description: "Source file encoding: utf-8 (default) | utf16le | latin1" },
        { long: "--skip-headers", description: "The CSV file has no header row; map columns positionally to the standard import order" },
      ],
      async run(ctx) {
        const filePath = ctx.args[0] as string | undefined;
        if (!filePath) {
          throw new CommandError(
            "Usage: pm csv validate <file> [--delimiter <char>] [--map col=field] [--auto-map] [--encoding enc] [--json]",
            EXIT_CODE.USAGE,
          );
        }

        const delimiter = resolveDelimiter(ctx.options["delimiter"] as string | undefined);
        const fieldMap = parseFieldMap(ctx.options["map"] as string | string[] | undefined);
        const autoMap = readBoolOption(ctx.options, "auto-map", "autoMap");
        const encoding = resolveEncoding(ctx.options["encoding"] as string | undefined);
        const skipHeaders = readBoolOption(ctx.options, "skip-headers", "skipHeaders");
        // `--json` is a host-owned global flag: extensions must not redeclare it
        // (the host rejects the registration) and must read it from ctx.global.
        const asJson = ctx.global?.json === true;
        const absolutePath = resolve(filePath);

        let report: CsvValidateReport;
        try {
          report = await withStatuses(ctx.pm_root, async () => validateCSV(absolutePath, { delimiter, fieldMap, autoMap, encoding, skipHeaders }));
        } catch (err: unknown) {
          const msg = errorMessage(err);
          const exitCode = /ENOENT|no such file/i.test(msg) ? EXIT_CODE.NOT_FOUND : EXIT_CODE.GENERIC_FAILURE;
          throw new CommandError(`Failed to validate: ${msg}`, exitCode);
        }

        // Human-readable summary on stderr (so --json stdout stays clean).
        console.error(`Rows: ${report.rowCount}`);
        console.error(`Detected columns: ${report.detectedColumns.join(", ") || "(none)"}`);
        console.error(`Mapped columns:   ${report.mappedColumns.join(", ") || "(none)"}`);
        if (report.autoMappings.length > 0) {
          console.error(`Auto-mapped columns: ${formatAutoMappings(report.autoMappings)}.`);
        }
        console.error(`Has 'title' column: ${report.hasTitleColumn ? "yes" : "no"}`);
        console.error(`Rows missing title: ${report.rowsMissingTitle}`);
        console.error(`Rows w/ unknown status: ${report.rowsWithUnknownStatus}`);
        console.error(`Rows w/ non-integer priority: ${report.rowsWithNonIntegerPriority}`);
        console.error(`Rows w/ out-of-range priority: ${report.rowsWithOutOfRangePriority}`);
        console.error(`Duplicate mapped columns: ${report.duplicateMappedColumns.join(", ") || "(none)"}`);
        for (const issue of report.issues) console.error(`  - ${issue}`);
        for (const w of report.fieldMapWarnings) console.error(`  Warning: ${w}`);
        console.error(report.ok ? "Validation OK." : "Validation FAILED (structural problems).");

        // Structural problems (no title column / empty) → non-zero exit.
        if (!report.ok) {
          if (asJson) {
            // Surface the structured report even on failure before throwing.
            console.error(JSON.stringify(report, null, 2));
          }
          throw new CommandError(
            "CSV is missing the required 'title' column (after --map).",
            EXIT_CODE.USAGE,
          );
        }

        return report as unknown as Record<string, unknown>;
      },
    });

    // -----------------------------------------------------------------------
    // Command: pm csv export [--output <file>]
    // -----------------------------------------------------------------------
    api.registerCommand({
      name: "csv export",
      description:
        "Export pm items to a CSV file (or print to stdout if --output is not given). " +
        `Columns: ${EXPORT_COLUMNS.join(", ")}.`,
      intent: "export pm items to a CSV file",
      examples: [
        "pm csv export",
        "pm csv export --output items.csv",
        "pm csv export --output backlog.csv --delimiter ';'",
        "pm csv export --status open --output todos.csv",
        "pm csv export --type Feature --output features.csv",
        "pm csv export --all-fields --output full.csv   # include custom workspace fields",
        "pm csv export --excel --output for-excel.csv",
      ],
      flags: [
        { long: "--output", value_name: "file", description: "Output file path (default: print to stdout)" },
        { long: "--delimiter", value_name: "char", description: "Field delimiter, or alias tab|comma|semicolon|pipe (default: ,)" },
        { long: "--status", value_name: "filter", description: "Filter by status: open | in_progress | blocked | closed | canceled | draft" },
        { long: "--type", value_name: "type", description: "Filter by item type" },
        { long: "--columns", value_name: "list", description: `Comma-separated columns to export, in order (default: all). Valid: ${EXPORT_COLUMNS.join(", ")} (plus any discovered custom fields)` },
        { long: "--all-fields", description: "Discover custom item fields registered in the workspace schema and append them as columns" },
        { long: "--discover-fields", description: "Alias for --all-fields" },
        { long: "--header", description: "Include the CSV header row (default: on). Pass --no-header to omit it." },
        { long: "--crlf", description: "Use CRLF line endings (RFC-4180 / Excel)" },
        { long: "--excel", description: "Excel-friendly output: CRLF line endings + a UTF-8 BOM prefix" },
      ],
      async run(ctx) {
        console.error("Fetching pm items…");
        const { csvText, count, eol, outputPath } = await prepareCsvExport(ctx.pm_root, ctx.options);

        if (count === 0) {
          console.error("No items found.");
          return { exported: 0 };
        }

        if (outputPath) {
          const absolutePath = resolve(outputPath);
          // Terminate the final record with the SAME EOL used between records
          // so `--crlf`/`--excel` output is uniformly CRLF (no lone trailing LF).
          writeFileSync(absolutePath, csvText + eol, "utf-8");
          console.error(`Exported ${count} item(s) to: ${absolutePath}`);
          return { exported: count, file: absolutePath };
        }

        // Print to stdout — return as data so the CLI host renders it
        console.error(`Exported ${count} item(s).`);
        return { exported: count, csv: csvText };
      },
    });

    // -----------------------------------------------------------------------
    // Exporter: csv-export  (native export pipeline — `pm csv-export export`)
    // Mirrors the importer so CSV is a first-class import/export pair.
    // -----------------------------------------------------------------------
    api.registerExporter("csv-export", async (ctx) => {
      const { csvText, count, eol, outputPath } = await prepareCsvExport(ctx.pm_root, ctx.options);

      if (outputPath) {
        const absolutePath = resolve(outputPath);
        // Match the inter-record EOL on the trailing terminator (no lone LF in --crlf/--excel).
        writeFileSync(absolutePath, csvText + eol, "utf-8");
        console.error(`csv-export: wrote ${count} item(s) to ${absolutePath}`);
        return { exported: count, file: absolutePath };
      }
      console.log(csvText);
      return { exported: count, csv: csvText };
    });

    // -----------------------------------------------------------------------
    // Importer: csv-import  (programmatic / config-driven)
    // -----------------------------------------------------------------------
    api.registerImporter("csv-import", async (ctx) => {
      // Configured SDK callers supply options.file; CLI callers supply args.
      const file = ctx.options["file"];
      const args = ctx.args.length > 0 ? ctx.args : typeof file === "string" ? [file] : [];
      return csvImport.run({ ...ctx, args });
    }, csvImport);
  },
} satisfies ExtensionModule & { readonly name: string; readonly version: string };

// ---------------------------------------------------------------------------
// Named exports — pure helpers exposed for unit testing (no side effects).
// ---------------------------------------------------------------------------
export {
  parseCSV,
  readBoolOption,
  serializeCSV,
  serializeField,
  stripBOM,
  resolveDelimiter,
  parseFieldMap,
  resolveImportFieldMap,
  applyFieldMap,
  normalizeStatus,
  parseTags,
  stringifyTags,
  encodeKeyTagValue,
  decodeKeyTagValue,
  errorMessage,
  normalizeKeyValue,
  selectExportColumns,
  resolveEncoding,
  validateParsedCSV,
  validateCSV,
  strictValidationIssues,
  parseImportFilter,
  rowMatchesFilter,
  discoverCustomFields,
  EXPORT_COLUMNS,
  IMPORT_COLUMNS,
  MAP_TARGETS,
  readBlockers,
  POSITIONAL_COLUMNS,
  StreamingCSVParser,
  streamCSVFile,
  levenshtein,
  suggestClosest,
  validateFieldMapTargets,
  checkMapSourcesPresent,
};
// ---------------------------------------------------------------------------
// Internal store helpers exposed for regression testing against oversized pm
// roots. Unlike the pure helpers above, these READ or WRITE the given pm root
// (they are not side-effect free) and are exported ONLY so the buffer-overrun
// and compensation regressions can drive them directly under a capped
// PM_LIST_MAX_BUFFER, independent of the write-bearing `csv import` command
// path. `describePmNullStatus` is a pure classifier exposed so the three
// null-status causes (buffer / spawn-error / signal) can be asserted directly
// with synthetic results.
// ---------------------------------------------------------------------------
export { loadAppliedByTransaction, itemStatus, compensateCreate };
// Complete-list surface: the shared refusal gate plus the two internal
// readers whose silently-partial behavior the regression tests pin. Exported
// ONLY for those tests; production callers keep using the command paths.
export { loadKeyIndex, buildCsvExport };
export { importCSV };
export type { CsvExportOptions, CsvImportOptions };
// `describePmNullStatus` is exported at its declaration above.
export type { ParsedRow, ImportRowFilter, DiscoveredField, AutoFieldMapping };

export { applyEditSession, exportEditSession, parseEditSession, editSessionHeader, EDIT_FIELDS, EditRefusal } from "./roundtrip.ts";
export type { EditSession, EditSessionRow, EditField, EditReceipt, EditConflict, EditRefusalCode } from "./roundtrip.ts";

export { importLineage, writeLineageBundle, lineageDigest, LINEAGE_FIELDS, LineageRefusal } from "./lineage.ts";
export type { LineageField, LineageOptions, CellLineage, RowLineage, LineageManifest, LineageBundle } from "./lineage.ts";

export { describeTable, previewTable, parseTableSchema, importNegotiatedTable, TableSchemaRefusal } from "./table-schema.ts";
export type { TableSchema, TableDomain, TableField, TableRefusalCode, TableReceipt, TableDescription, DescribeTableOptions } from "./table-schema.ts";

export { previewJoins, applyJoins, JoinRefusal } from "./join-plans.ts";
export type { JoinInput, JoinPlan, JoinReceipt, JoinIssue, JoinApplyOptions, JoinRefusalCode } from "./join-plans.ts";
export { admitCSV, assertCSVAdmission, AdmissionRefusal, ADMISSION_LIMITS } from "./admission.ts";
export type { AdmissionOptions, AdmissionReceipt, AdmissionRefusalCode, AdmissionDiagnostics } from "./admission.ts";
