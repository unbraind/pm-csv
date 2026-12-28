import "./support/isolated-environment.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test, type TestContext } from "node:test";
import { PmClient, commitWorkspaceTransaction } from "@unbrained/pm-cli/sdk";
import { completionDayOf } from "../closing.ts";
import { buildCsvExport, importCSV, parseCSV, strictValidationIssues, validateParsedCSV } from "../index.ts";

// The import runs the pm command: take the one of this project, not another one on this machine.
process.env.PATH = [join(import.meta.dirname, "..", "node_modules", ".bin"), process.env.PATH].join(delimiter);

const REASON = "Fixed, and \"checked\"\non both phones", DAY = "2026-12-01T09:00:00.000Z";
/** What a tracker says about the end of an item. */
interface End { status: string; close_reason?: string; completed_at?: string }

/** A new tracker with its own folder for files. */
async function tracker(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "csv-closing-")), pmRoot = join(root, ".agents", "pm");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const client = new PmClient({ cwd: root, pmRoot, author: "fixture", noExtensions: true });
  await client.init("garden", { defaults: true, mergeFence: false, agentGuidance: "skip" });
  /** The end of each item by its title. */
  const ends = async (): Promise<Record<string, End>> => {
    const { items } = await client.list({ status: "all", full: true }) as { items: Array<End & { title: string }> };
    return Object.fromEntries(items.map(({ title, status, close_reason, completed_at }) => [title, { status, ...(close_reason ? { close_reason } : {}), ...(completed_at ? { completed_at } : {}) }]));
  };
  /** Import a table and return the receipt and what the tracker then holds. */
  const load = async (csv: string, options: Record<string, unknown> = {}) => {
    const file = join(root, "in.csv");
    writeFileSync(file, csv);
    const result = await importCSV(pmRoot, file, { delimiter: ",", fieldMap: {}, dryRun: false, commitTransaction: (input) => commitWorkspaceTransaction({ ...input, pmRoot }), ...options });
    return { result, ends: await ends() };
  };
  return { pmRoot, client, load, ends };
}

for (const [how, options] of [["", {}], [", in one transaction", { atomic: true, keyField: "title" }], [", with an admitted plan", { atomic: true, admission: {} }]] as const) {
  test(`reason and day of completion survive the export and the import into another tracker${how}`, async (t) => {
    const source = await tracker(t), target = await tracker(t);
    await source.client.create({ title: "Done", type: "Task", status: "closed", closeReason: REASON, completedAt: DAY });
    await source.client.update((await source.client.create({ title: "Dropped", type: "Task" })).item.id, { status: "canceled", closeReason: "Too late" });
    await source.client.create({ title: "Open", type: "Task" });
    const { csvText } = buildCsvExport(source.pmRoot, { columns: ["title", "type", "status", "close_reason", "completed_at"], delimiter: "," });
    const { result, ends } = await target.load(csvText, options);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(ends, await source.ends());
    assert.deepEqual(ends.Done, { status: "closed", close_reason: REASON, completed_at: DAY });
    assert.deepEqual(ends.Dropped, { status: "canceled", close_reason: "Too late" });
  });
}

test("a keyed import changes reason and day of an item that ended, and leaves them alone when the cells are empty", async (t) => {
  const { load, client } = await tracker(t), options = { keyField: "title" };
  await load("title,status,close_reason,completed_at\nRoses,closed,Planted,2026-12-01\nBeans,canceled,No seeds,2026-12-01\nPeas,open,,\n", options);
  assert.deepEqual((await load("title,status,close_reason,completed_at\nRoses,closed,-,\nBeans,canceled,,\nPeas,closed,Eaten,2026-12-03\n", options)).ends, {
    Roses: { status: "closed", close_reason: "Planted", completed_at: "2026-12-01T00:00:00.000Z" },
    Beans: { status: "canceled", close_reason: "No seeds" },
    Peas: { status: "closed", close_reason: "Eaten", completed_at: "2026-12-03T00:00:00.000Z" },
  });
  await client.create({ title: "Corn", type: "Task", tags: "csv-key:corn" });
  // Without a status, reason and day belong only to items that ended. A canceled item can still be closed.
  const { result, ends } = await load("title,close_reason,completed_at,status\nRoses,Planted twice,2026-12-02,\nCorn,Not yet,2026-12-02,\nBeans,Found some,2026-12-04,closed\n", options);
  assert.deepEqual([result.errors, result.updated], [[], 3]);
  assert.deepEqual([ends.Roses, ends.Corn, ends.Beans], [
    { status: "closed", close_reason: "Planted twice", completed_at: "2026-12-02T00:00:00.000Z" }, { status: "open" },
    { status: "closed", close_reason: "Found some", completed_at: "2026-12-04T00:00:00.000Z" }]);
});

test("a day that is no date refuses the row before anything is written", async (t) => {
  const { load } = await tracker(t), options = { keyField: "title" };
  await load("title,status\nRoses,open\n", options);
  const { result, ends } = await load("title,status,completed_at\nBeans,closed,some day\nRoses,closed,2026-13-40\nPeas,open,some day\n", options);
  assert.deepEqual(ends, { Roses: { status: "open" }, Peas: { status: "open" } });
  assert.equal(result.errors.length, 2);
  assert.match(result.errors[0]!, /^Row 2: create failed — completed_at "some day" is no date\. Use YYYY-MM-DD or an ISO time\. Nothing was written/u);
  const report = validateParsedCSV(["title", "completed_at"], [["a", "some day"], ["b", "2026-12-01"], ["c", "-"], ["d", ""]], {});
  assert.equal(report.rowsWithUnreadableCompletedAt, 1);
  assert.match(report.issues.join(), /1 row\(s\) have a completed_at that is no date/u);
  assert.deepEqual(strictValidationIssues(report), ["1 row(s) with a completed_at that is no date"]);
});

test("an export names the day on which an older item was closed", () => {
  assert.deepEqual([{ completed_at: DAY, closed_at: "2026-12-05" }, { closed_at: "2026-12-05" }, {}].map(completionDayOf), [DAY, "2026-12-05", ""]);
});

test("the export has both columns at its end", async (t) => {
  const { pmRoot, client } = await tracker(t);
  await client.create({ title: "Open", type: "Task" });
  assert.deepEqual(parseCSV(buildCsvExport(pmRoot, { columns: ["title", "completed_at"], delimiter: "," }).csvText), [["title", "completed_at"], ["Open", ""]]);
});
