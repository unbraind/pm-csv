/** How the work of a row ended: the columns `close_reason` and `completed_at`. */
import { resolveIsoOrRelative } from "@unbrained/pm-cli/sdk";

/** The two values of a row; a missing one says nothing. */
export interface Closing { close_reason?: string; completed_at?: string }
/** Arguments for `pm close` and `pm update`; `--close-reason` belongs only to the latter. */
export interface ClosingArguments { reason: string[]; day: string[] }

/**
 * Whether pm can read a day of completion.
 *
 * @param value - The text of the cell.
 * @returns False for a text that is no date.
 */
export function isCompletionDay(value: string): boolean {
  try { return Boolean(resolveIsoOrRelative(value)); } catch { return false; }
}

/**
 * The options that write reason and day to an item that ended. Only a closed item
 * was completed, so a canceled one gets the reason alone, and an open one nothing.
 *
 * A wrong day is refused here, before anything is written: the row would
 * otherwise leave an item behind that is created and not closed.
 *
 * @param row - The values of the row.
 * @param status - The status of the item after the import.
 * @returns The arguments; empty lists when there is nothing to write.
 */
export function closingArguments({ close_reason, completed_at }: Closing, status: string | undefined): ClosingArguments {
  const reason = status === "closed" || status === "canceled" ? close_reason : undefined, day = status === "closed" ? completed_at : undefined;
  if (day !== undefined && !isCompletionDay(day)) throw new Error(`completed_at "${day}" is no date. Use YYYY-MM-DD or an ISO time. Nothing was written for this row`);
  return { reason: reason === undefined ? [] : ["--close-reason", reason], day: day === undefined ? [] : ["--completed-at", day] };
}

/**
 * The day on which an item ended. Items from older versions of pm have only the
 * day on which they were closed in the tracker.
 *
 * @param item - An item with its metadata.
 * @returns The day, or an empty text while the item is open.
 */
export const completionDayOf = (item: { completed_at?: string; closed_at?: string }): string => item.completed_at ?? item.closed_at ?? "";
