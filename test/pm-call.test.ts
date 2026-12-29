/** Rows written through the client of the running pm are the same as rows written by a process of their own. */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { test } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { importCSV } from "../index.ts";
import { callPm, readArguments, throughClient } from "../pm-call.ts";

const ROWS = `id,title,type,status,tags,body,parent,blocked_by,close_reason,completed_at
r1,Epic,Epic,open,a;b,-,,,,
r2,Child,Task,in_progress,,"Two
lines",r1,r3,,
r3,Closed,Issue,closed,,,,,Not needed,2026-10-01T10:00:00Z
r4,Canceled,Task,canceled,,,,,Dropped,
r5,Wrong,Nonsense,open,,,,,,
r6,Later parent,Task,open,,,r7,,,
r7,Parent,Epic,open,,,,,,
`;
/** The second time, one row gets another title and tags, and one is closed. */
const CHANGED = ROWS.replace("r1,Epic,Epic,open,a;b", "r1,Epic two,Epic,open,b;c").replace("r2,Child,Task,in_progress", "r2,Child,Task,closed");

const CLI = resolve(import.meta.dirname, "..", "node_modules", "@unbrained", "pm-cli", "dist", "cli.js");

/** What two imports stored, without what differs between two projects, and how many pm processes they started. */
interface Stored { receipts: unknown[]; rows: { title: string; body?: unknown }[]; processes: number }

/** Import both files into a new project, with the pm of this package on the PATH. */
async function stored(t: { after(fn: () => void): void }, native: boolean, stream: boolean): Promise<Stored> {
  const root = mkdtempSync(join(tmpdir(), "csv-call-")), pmRoot = join(root, ".agents", "pm"), file = join(root, "rows.csv");
  const bin = join(root, "bin"), calls = join(root, "calls"), path = process.env.PATH;
  mkdirSync(bin);
  writeFileSync(calls, "");
  const [log, node, cli] = [calls, process.execPath, CLI].map((name) => `'${name.replaceAll("'", "'\\''")}'`);
  writeFileSync(join(bin, "pm"), `#!/bin/sh\necho call >> ${log}\nexec ${node} ${cli} "$@"\n`);
  chmodSync(join(bin, "pm"), 0o755);
  process.env.PATH = `${bin}${delimiter}${path}`;
  t.after(() => { process.env.PATH = path; rmSync(root, { recursive: true, force: true }); });
  const client = new PmClient({ cwd: root, pmRoot, author: "fixture" });
  await client.init("own", { defaults: true, mergeFence: false, agentGuidance: "skip" });
  const receipts: unknown[] = [];
  for (const rows of [ROWS, CHANGED]) {
    writeFileSync(file, rows);
    const { imported, updated, skipped, errors } = await throughClient(native ? client : undefined, () => importCSV(pmRoot, file, { delimiter: ",", fieldMap: {}, dryRun: false, keyField: "id", stream }));
    receipts.push({ imported, updated, skipped, errors: errors.length });
  }
  const { items } = await client.listAllComplete({ includeBody: true });
  const names = new Map(items.map((item) => [item.id, item.title]));
  const rows = items.map((item) => ({
    title: item.title, type: item.type, status: item.status, tags: item.tags, body: item.body, close_reason: item.close_reason,
    parent: names.get(item.parent ?? ""), blocked_by: names.get(item.blocked_by ?? ""), completed: item.completed_at?.startsWith("2026-10-01"),
  })).sort((a, b) => a.title.localeCompare(b.title));
  process.env.PATH = path;
  return { receipts, rows, processes: readFileSync(calls, "utf8").split("\n").length - 1 };
}

for (const stream of [false, true]) {
  // Windows starts no shell script by the name of pm, so nothing would be counted there.
  test(`both ways store the same items${stream ? " from a stream" : ""}`, { skip: process.platform === "win32" }, async (t) => {
    const native = await stored(t, true, stream), spawned = await stored(t, false, stream);
    const epic = native.rows.find(({ title }) => title === "Epic two")!;
    // A process takes a single dash as a request to read the standard input and stores nothing.
    assert.equal(epic.body, "-");
    epic.body = spawned.rows.find(({ title }) => title === "Epic two")!.body;
    assert.deepEqual(native.rows, spawned.rows);
    assert.deepEqual(native.receipts, spawned.receipts);
    assert.deepEqual(native.receipts, [{ imported: 6, updated: 0, skipped: 1, errors: 1 }, { imported: 0, updated: 6, skipped: 1, errors: 1 }]);
    assert.equal(native.processes, 2, "one process per import, which reads the keys");
    assert.ok(spawned.processes > 14, `${spawned.processes} processes for 14 rows`);
  });
}

test("the arguments of the command line become the options of the client", () => {
  assert.deepEqual(readArguments(["--path", "p", "update", "x-1", "--title", "--json", "--add-tags", "a;b, c", "--unset", "parent", "--unset", "sprint", "--clear-deps", "--close-reason", "Done"]),
    { command: "update", id: "x-1", options: { title: "--json", addTags: ["a", "b", "c"], unset: ["parent", "sprint"], clearDeps: true, closeReason: "Done" } });
});

test("a refusal and a NUL byte are reported like those of a process", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "csv-call-")), pmRoot = join(root, ".agents", "pm");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const client = new PmClient({ cwd: root, pmRoot, author: "fixture" });
  await client.init("own", { defaults: true, mergeFence: false, agentGuidance: "skip" });
  const missing = await throughClient(client, () => callPm(["--path", pmRoot, "get", "own-none", "--json"], 1024));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /own-none/);
  await assert.rejects(async () => throughClient(client, () => callPm(["--path", pmRoot, "create", "--title", "a\0b"], 1024)), /NUL byte/);
  const broken = { get: () => { throw "no error object"; } } as unknown as PmClient;
  assert.equal((await throughClient(broken, () => callPm(["--path", pmRoot, "get", "own-1"], 1024))).stderr, "no error object");
});
