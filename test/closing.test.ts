import "./support/isolated-environment.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test, type TestContext } from "node:test";
import { PmClient, commitWorkspaceTransaction } from "@unbrained/pm-cli/sdk";
import { createExtensionTestHarness } from "@unbrained/pm-cli/sdk/testing";
import { completionDayOf } from "../closing.ts";
import { throughClient } from "../pm-call.ts";
import extension, { atomicTransactionId, buildCsvExport, importCSV, parseCSV, strictValidationIssues, validateParsedCSV } from "../index.ts";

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

/** The three ways to import a table. */
const WAYS = [["", {}], [", in one transaction", { atomic: true }], [", with an admitted plan", { atomic: true, admission: {} }]] as const;

for (const [how, options] of WAYS) {
  test(`reason and day of completion survive the export and the import into another tracker${how}`, async (t) => {
    const source = await tracker(t), target = await tracker(t), oracle = await tracker(t);
    await source.client.create({ title: "Done", type: "Task", status: "closed", closeReason: REASON, completedAt: DAY });
    await source.client.update((await source.client.create({ title: "Dropped", type: "Task" })).item.id, { status: "canceled", closeReason: "Too late" });
    await source.client.create({ title: "Open", type: "Task" });
    const { csvText } = buildCsvExport(source.pmRoot, { columns: ["title", "type", "status", "close_reason", "completed_at"], delimiter: "," });
    const { result, ends } = await target.load(csvText, { ...options, keyField: "title" });
    assert.deepEqual(result.errors, []);
    assert.deepEqual([ends.Done, ends.Open], [{ status: "closed", close_reason: REASON, completed_at: DAY }, { status: "open" }]);
    // pm up to 2026.12.25 loses the reason of a new canceled item, so compare with what pm itself stores.
    await oracle.client.create({ title: "Dropped", type: "Task", status: "canceled", closeReason: "Too late" });
    assert.deepEqual(ends.Dropped, (await oracle.ends()).Dropped);
    // The same table once more names the reason of the existing item.
    assert.deepEqual((await target.load(csvText.replace("Too late", "Really too late"), { ...options, keyField: "title" })).ends.Dropped, { status: "canceled", close_reason: "Really too late" });
  });
}

for (const [how, way] of [...WAYS, [", as a stream", { stream: true }]] as const) {
  test(`statuses of the project's own survive the export and the import${how}`, async (t) => {
    const source = await tracker(t), target = await tracker(t);
    for (const { client } of [source, target]) {
      for (const [status, role] of [["shipped", ["terminal"]], ["dropped", ["terminal", "terminal_canceled"]], ["review", ["active"]]] as const) await client.schemaAddStatus(status, { role: [...role] });
    }
    for (const status of ["shipped", "dropped", "review"]) {
      const { id } = (await source.client.create({ title: status, type: "Task" })).item;
      await source.client.update(id, { status, ...(status === "review" ? {} : { closeReason: `Why ${status}` }), ...(status === "shipped" ? { completedAt: DAY } : {}) });
    }
    const { csvText } = buildCsvExport(source.pmRoot, { columns: ["title", "type", "status", "close_reason", "completed_at"], delimiter: "," });
    const options = { ...way, keyField: "title" }, first = await target.load(csvText, options);
    // pm 2026.12.29 and older take the day on create only for `closed`, and an admitted plan writes each row once.
    const shipped = { status: "shipped", close_reason: "Why shipped", ..."admission" in way && !first.ends.shipped!.completed_at ? {} : { completed_at: DAY } };
    assert.deepEqual([first.result.errors, first.ends], [[], { shipped, dropped: { status: "dropped", close_reason: "Why dropped" }, review: { status: "review" } }]);

    // An existing item gets the new reason and day, and a row without a reason says that it was imported.
    const next = await target.load(`title,status,close_reason,completed_at\nshipped,Shipped,Sent again,2026-12-02\nreview,shipped,,\n`, options);
    assert.deepEqual([next.result.errors, next.result.updated], [[], 2]);
    assert.deepEqual([next.ends.shipped, next.ends.review!.status, next.ends.review!.close_reason], [
      { status: "shipped", close_reason: "Sent again", completed_at: "2026-12-02T00:00:00.000Z" }, "shipped", "Imported (source status: shipped)"]);
  });
}

test("a day that could not be stored is reported with its item, and a transaction that broke off there is finished", async (t) => {
  const { pmRoot, client, load, ends } = await tracker(t), table = `title,status,close_reason,completed_at\nRoses,shipped,Sold,${DAY}\n`;
  await client.schemaAddStatus("shipped", { role: ["terminal"] });
  const failing = Object.assign(Object.create(client) as PmClient, { update: () => Promise.reject(new Error("the disk is full")) });
  const { result } = await throughClient(failing, () => load(table));
  assert.match(result.errors[0]!, /item garden-\w+ was created .* completed_at may be missing: the disk is full\. Check the item by id/u);
  const [item] = (await client.list({ status: "all" }) as { items: Array<{ id: string }> }).items;
  assert.deepEqual(await ends(), { Roses: { status: "shipped", close_reason: "Sold" } });

  // The state that a transaction leaves when it breaks off between the two writes of its row.
  const transaction = atomicTransactionId(join(pmRoot, "..", "..", "in.csv"));
  await client.update(item!.id, { addTags: [`csv-tx:${transaction}`, `csv-txrow:${transaction}#0`] });
  assert.deepEqual((await load(table, { atomic: true })).ends, { Roses: { status: "shipped", close_reason: "Sold", completed_at: DAY } });
  assert.equal((await client.list({ status: "all" }) as { items: unknown[] }).items.length, 1, "the row is not imported twice");
});

test("the filter, strict mode and the validation know the statuses of the project", async (t) => {
  const { pmRoot, client, ends } = await tracker(t);
  await client.schemaAddStatus("shipped", { role: ["terminal"] });
  const file = join(pmRoot, "..", "table.csv"), harness = await createExtensionTestHarness(extension, { name: "pm-csv", capabilities: ["commands", "importers", "schema"] });
  t.after(() => harness.deactivate());
  writeFileSync(file, "title,status\nRoses,shipped\nBeans,open\n");
  /** Run a command of the package in the project. */
  const run = async (command: string, options: Record<string, unknown> = {}) => (await harness.runCommand({ command, args: [file], options, pmRoot, global: { json: true, author: "fixture" } })).result as Record<string, unknown>;
  assert.equal((await run("csv validate")).rowsWithUnknownStatus, 0);
  await run("csv import", { status: "shipped", strict: true });
  assert.deepEqual(Object.entries(await ends()).map(([title, { status }]) => [title, status]), [["Roses", "shipped"]]);
  writeFileSync(file, "title,status\nPeas,shiped\n");
  assert.equal((await run("csv validate")).rowsWithUnknownStatus, 1);
  await assert.rejects(run("csv import", { strict: true }), /unknown status/u);
});

for (const [how, way] of WAYS) {
  test(`a keyed import changes reason and day of an item that ended, and leaves them alone when the cells are empty${how}`, async (t) => {
    const { load, client } = await tracker(t), options = { ...way, keyField: "title" };
    await load("title,status,close_reason,completed_at\nRoses,closed,Planted,2026-12-01\nBeans,open,,\nPeas,open,,\n", options);
    await load("title,status,close_reason,completed_at\nBeans,canceled,No seeds,2026-12-01\n", options);
    assert.deepEqual((await load("title,status,close_reason,completed_at\nRoses,closed,-,\nBeans,canceled,,\nPeas,closed,Eaten,2026-12-03\n", options)).ends, {
      Roses: { status: "closed", close_reason: "Planted", completed_at: "2026-12-01T00:00:00.000Z" },
      Beans: { status: "canceled", close_reason: "No seeds" },
      Peas: { status: "closed", close_reason: "Eaten", completed_at: "2026-12-03T00:00:00.000Z" },
    });
    await client.create({ title: "Corn", type: "Task", tags: "csv-key:corn" });
    // Without a status, reason and day belong only to items that ended. A canceled item can still be closed.
    const close = "title,close_reason,completed_at,status\nBeans,Found some,2026-12-04,closed\n";
    const { result, ends } = await load(`${close}Roses,Planted twice,2026-12-02,\nCorn,Not yet,2026-12-02,\n`, options);
    assert.deepEqual([result.errors, result.updated], [[], 3]);
    assert.deepEqual([ends.Roses, ends.Corn, ends.Beans], [
      { status: "closed", close_reason: "Planted twice", completed_at: "2026-12-02T00:00:00.000Z" }, { status: "open" },
      { status: "closed", close_reason: "Found some", completed_at: "2026-12-04T00:00:00.000Z" }]);
  });
}

test("a transaction with a finished row can be repeated, until its item is open again", async (t) => {
  const { load, client } = await tracker(t), table = "title,status,assignee\nRoses,closed,bob\n";
  assert.deepEqual([(await load(table, { atomic: true })).result.imported, (await load(table, { atomic: true })).result.imported], [1, 0]);
  const { items } = await client.list({ status: "all" }) as { items: Array<{ id: string }> };
  await client.update(items[0]!.id, { status: "open" });
  await assert.rejects(load(table, { atomic: true }), /replay scope differs/u);
  // An open row expects its assignee, also when somebody closed the item in the meantime.
  const open = "title,status,assignee\nBeans,open,bob\n";
  await load(open, { atomic: true });
  await client.close((await client.list({ status: "open" }) as { items: Array<{ id: string; title: string }> }).items.find(({ title }) => title === "Beans")!.id, "done");
  await assert.rejects(load(open, { atomic: true }), /replay scope differs/u);
});

test("a day that is no date refuses the row before anything is written", async (t) => {
  const { load } = await tracker(t), options = { keyField: "title" };
  await load("title,status\nRoses,open\n", options);
  const { result, ends } = await load("title,status,completed_at\nBeans,closed,some day\nRoses,closed,2026-13-40\nPeas,open,some day\n", options);
  assert.deepEqual(ends, { Roses: { status: "open" }, Peas: { status: "open" } });
  assert.equal(result.errors.length, 2);
  const zero = await load("title,status,close_reason\nBeans,closed,a\0b\nCorn,canceled,a\0b\n", options);
  assert.deepEqual([Object.keys(zero.ends), zero.result.errors.length], [["Roses", "Peas"].sort((a, b) => Object.keys(zero.ends).indexOf(a) - Object.keys(zero.ends).indexOf(b)), 2]);
  assert.match(zero.result.errors[0]!, /close_reason has a NUL character/u);
  assert.match(result.errors[0]!, /^Row 2: create failed — completed_at "some day" is no date\. Use YYYY-MM-DD or an ISO time\. Nothing was written/u);
  const report = validateParsedCSV(["title", "completed_at"], [["a", "some day"], ["b", "2026-12-01"], ["c", "-"], ["d", ""]], {});
  assert.equal(report.rowsWithUnreadableCompletedAt, 1);
  assert.match(report.issues.join(), /1 row\(s\) have a completed_at that is no date/u);
  assert.deepEqual(strictValidationIssues(report), ["1 row(s) with a completed_at that is no date"]);
});

test("an export names the day on which an older item was closed", () => {
  const days = { completed_at: DAY, closed_at: "2026-12-05" };
  assert.deepEqual([{ status: "closed", ...days }, { status: "closed", closed_at: "2026-12-05" }, { status: "open" }, { status: "canceled", ...days }].map(completionDayOf), [DAY, "2026-12-05", "", ""]);
});

test("the export has both columns at its end", async (t) => {
  const { pmRoot, client } = await tracker(t);
  await client.create({ title: "Open", type: "Task" });
  assert.deepEqual(parseCSV(buildCsvExport(pmRoot, { columns: ["title", "completed_at"], delimiter: "," }).csvText), [["title", "completed_at"], ["Open", ""]]);
});
