import "./support/isolated-environment.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test, type TestContext } from "node:test";
import { PmClient, commitWorkspaceTransaction } from "@unbrained/pm-cli/sdk";
import { buildCsvExport, importCSV, parseCSV, resolveImportFieldMap, POSITIONAL_COLUMNS } from "../index.ts";

// The import runs the pm command: take the one of this project, not another one on this machine.
process.env.PATH = [join(import.meta.dirname, "..", "node_modules", ".bin"), process.env.PATH].join(delimiter);

const TEXT = "Pictures lie on their side,\n\"always\"";

/** A new tracker with its own folder for files. */
async function tracker(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "csv-description-")), pmRoot = join(root, ".agents", "pm");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const client = new PmClient({ cwd: root, pmRoot, author: "fixture", noExtensions: true });
  await client.init("garden", { defaults: true, mergeFence: false, agentGuidance: "skip" });
  /** Import a table and return what the tracker then holds. */
  const load = async (csv: string, options: Record<string, unknown> = {}) => {
    const file = join(root, "in.csv");
    writeFileSync(file, csv);
    const result = await importCSV(pmRoot, file, { delimiter: ",", fieldMap: {}, dryRun: false, commitTransaction: (input) => commitWorkspaceTransaction({ ...input, pmRoot }), ...options });
    const { items } = await client.list({ status: "all", full: true, includeBody: true }) as { items: { title: string; description: string; body?: string }[] };
    return { result, items: items.map(({ title, description, body }) => ({ title, description, body: body ?? "" })).sort((a, b) => a.title.localeCompare(b.title)) };
  };
  return { pmRoot, client, load };
}

test("a description survives the export and the import into another tracker", async (t) => {
  const source = await tracker(t), target = await tracker(t);
  await source.client.create({ title: "Photos rotate", type: "Issue", description: TEXT, body: "Long text" });
  await source.client.create({ title: "Without", type: "Task", description: "" });
  const { csvText } = buildCsvExport(source.pmRoot, { columns: ["title", "type", "body", "description"], delimiter: "," });
  assert.equal(parseCSV(csvText).find(([title]) => title === "Photos rotate")?.[3], TEXT);
  assert.deepEqual((await target.load(csvText)).items, [{ title: "Photos rotate", description: TEXT, body: "Long text" }, { title: "Without", description: "", body: "" }]);
});

for (const atomic of [false, true]) {
  test(`a keyed import changes the description and leaves it alone when the cell is empty${atomic ? ", in one transaction" : ""}`, async (t) => {
    const { load } = await tracker(t);
    const options = { keyField: "title", atomic };
    await load("title,description\nRoses,Before March\nBeans,From May\n", options);
    await load("title,description\nBeans,-\n", options);
    const { items } = await load("title,description,priority\nRoses,In April,1\nBeans,,2\n", options);
    assert.deepEqual(items, [{ title: "Beans", description: "From May", body: "" }, { title: "Roses", description: "In April", body: "" }]);
  });
}

test("a header called description means the description, and files without a header keep their twelve columns", async (t) => {
  assert.deepEqual(resolveImportFieldMap(["title", "description", "notes"], {}, true).fieldMap, { notes: "body" });
  assert.deepEqual(resolveImportFieldMap(["title", "desc"], {}, true).fieldMap, {}, "a column that --key may name keeps its name");
  assert.deepEqual(POSITIONAL_COLUMNS, ["title", "type", "status", "priority", "tags", "deadline", "body", "parent", "assignee", "sprint", "release", "blocked_by"]);
  const { load } = await tracker(t);
  assert.deepEqual((await load("Roses,Task,open,2,,,Long text\n", { skipHeaders: true })).items, [{ title: "Roses", description: "", body: "Long text" }]);
});
