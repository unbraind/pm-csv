/** An export of a tracker that comes back into the same tracker with `--key id`. */
import "./support/isolated-environment.ts";
import extension from "../index.ts";
import { readOrigin, throughClient } from "../pm-call.ts";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { createExtensionTestHarness } from "@unbrained/pm-cli/sdk/testing";
import test, { type TestContext } from "node:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

/** A tracker with three linked items, and the import and export of the package. */
async function tracker(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "csv-own-items-")), pmRoot = join(dir, ".agents", "pm"), file = join(dir, "table.csv");
  const client = new PmClient({ cwd: dir, pmRoot, author: "fixture", noExtensions: true });
  await client.init("demo", { defaults: true, agentGuidance: "skip", mergeFence: false });
  const shed = (await client.create({ title: "Build a shed", type: "Feature", description: "With a door", tags: "garden,wood", deadline: "2027-05-01T17:30:00.000Z" })).item.id;
  const roof = (await client.create({ title: "Cover the roof", type: "Task", description: "Use tar", parent: shed })).item.id;
  const wall = (await client.create({ title: "Paint the wall", type: "Task", description: "White" })).item.id;
  await client.close(wall, "Painted twice");
  const harness = await createExtensionTestHarness(extension, { name: "pm-csv", capabilities: ["commands", "importers", "schema"] });
  const said: string[] = [];
  t.mock.method(console, "error", (line: string) => { said.push(line); });
  t.after(async () => { await harness.deactivate(); rmSync(dir, { recursive: true, force: true }); });
  const run = async (command: string, options: Record<string, unknown>, ...args: string[]) =>
    (await harness.runCommand({ command, args, pmRoot, options })).result as { imported?: number; updated?: number; errors?: string[] };
  await run("csv export", { output: file });
  return {
    client, pmRoot, file, said, run, shed, roof, wall, table: readFileSync(file, "utf8"),
    items: async () => (await client.listAllComplete({ includeBody: true })).items.sort((a, b) => a.id < b.id ? -1 : 1),
  };
}

for (const [mode, options] of [["a plain", {}], ["a streamed", { stream: true }], ["an atomic", { atomic: true }]] as const) {
  test(`${mode} import with --key id changes the own items of an export and copies none`, async (t) => {
    const { file, said, run, roof, table, items } = await tracker(t);
    const before = await items();
    writeFileSync(file, table.replace("Cover the roof", "Cover the new roof"));
    const { imported, updated, errors } = await run("csv import", { key: "id", ...options }, file);
    assert.deepEqual([imported, updated, errors ?? []], [0, 3, []]);
    const after = await items();
    assert.deepEqual(after.map(({ id, title, parent, status, deadline }) => [id, title, parent, status, deadline]),
      before.map(({ id, title, parent, status, deadline }) => [id, id === roof ? "Cover the new roof" : title, parent, status, deadline]));
    assert.ok(!said.some((line) => line.includes("mean a new item")), said.join("\n"));
  });

  test(`${mode} import makes a new item for an own id with another time of creation, and says so`, async (t) => {
    const { file, said, run, wall, items } = await tracker(t);
    const before = await items();
    writeFileSync(file, `id,title,created_at\n${wall},Another wall,2020-02-31T00:00:00.000Z\n${wall.toUpperCase()}-x,Third wall,\n`);
    await run("csv import", { key: "id", ...options, "dry-run": true }, file);
    assert.ok(said.some((line) => line.startsWith(`1 row(s) have the id of an item of this tracker and no or another created_at, such as ${wall}, so they mean a new item and not that one.`)), said.join("\n"));
    const { imported, updated } = await run("csv import", { key: "id", ...options }, file);
    assert.deepEqual([imported, updated], [2, 0]);
    // Once for the preview and once for the import.
    assert.equal(said.filter((line) => line.includes("mean a new item") && line.includes("pm csv checkout")).length, 2, said.join("\n"));
    const after = await items();
    assert.deepEqual(after.filter(({ id }) => before.some((item) => item.id === id)), before);
    assert.equal(after.length, before.length + 2);
    // The next import of the same file finds the new items by their key and has nothing to say.
    const lines = said.length;
    const again = await run("csv import", { key: "id", ...options }, file);
    // For an atomic import the same file is the same transaction, which is applied already.
    assert.deepEqual([again.imported, again.updated], [0, mode === "an atomic" ? 0 : 2]);
    assert.ok(!said.slice(lines).some((line) => line.includes("mean a new item")), said.slice(lines).join("\n"));
  });
}

test("another key does not look at the ids of the tracker", async (t) => {
  const { file, said, run, shed, table, items } = await tracker(t);
  // A title that is the id of an item, with the time of creation of that item.
  writeFileSync(file, table.replace("Build a shed", shed));
  assert.equal((await run("csv import", { key: "title" }, file)).imported, 3);
  assert.equal((await items()).find(({ id }) => id === shed)?.title, "Build a shed");
  assert.ok(!said.some((line) => line.includes("mean a new item")), said.join("\n"));
});

test("a renamed time of creation still finds the item", async (t) => {
  const { file, run, table, roof, items } = await tracker(t);
  writeFileSync(file, table.replace("created_at", "Created").replace("Cover the roof", "Cover the new roof"));
  const { imported, updated } = await run("csv import", { key: "id", map: "Created=created_at" }, file);
  assert.deepEqual([imported, updated], [0, 3]);
  assert.equal((await items()).find(({ id }) => id === roof)?.title, "Cover the new roof");
});

for (const [mode, options] of [["a plain", {}], ["a streamed", { stream: true }], ["an atomic", { atomic: true }]] as const) {
  test(`${mode} import of an own export without a key says that it makes new items`, async (t) => {
    const { file, said, run, table, items } = await tracker(t);
    const hints = () => said.filter((line) => line.includes("looks like an export of this tracker") && line.includes("--key id"));
    await run("csv import", { ...options, "dry-run": true }, file);
    assert.equal(hints().length, 1, said.join("\n"));
    assert.equal((await run("csv import", { ...options }, file)).imported, 3);
    assert.equal(hints().length, 2, "once for each run");
    assert.equal((await items()).length, 6);
    const [header, ...rows] = table.trim().split("\n");
    // The first row counts although the import leaves it out, and only the first one.
    const column = header!.split(",").indexOf("title"), untitled = rows[0]!.split(",").map((cell, index) => index === column ? "" : cell).join(",");
    writeFileSync(file, [header, untitled, ...rows.slice(1)].join("\n"));
    await run("csv import", { ...options, "dry-run": true }, file);
    assert.equal(hints().length, 3, said.join("\n"));
    assert.ok(hints()[2]!.includes(`first row is ${rows[0]!.slice(0, rows[0]!.indexOf(","))}.`));
    writeFileSync(file, [header, rows[0]!.replace("demo-", "other-"), ...rows.slice(1)].join("\n"));
    await run("csv import", { ...options, "dry-run": true }, file);
    // A table of another tracker, ids that no item can have, an option instead of an id, and an id without its prefix.
    for (const changed of [rows.map((row) => `--help${row.slice(row.indexOf(","))}`), rows.map((row) => `demo-\0${row.slice(row.indexOf(","))}`), rows.map((row) => row.slice("demo-".length)), rows.map((row) => row.replaceAll("T", "t")), rows.map((row) => `../../${row}`), rows.map((row) => `demo-nowhere${row.slice(row.indexOf(","))}`)]) {
      writeFileSync(file, [header, ...changed].join("\n"));
      await run("csv import", { ...options, "dry-run": true }, file);
    }
    writeFileSync(file, "title\nOnly a title\n");
    await run("csv import", { ...options }, file);
    assert.equal(hints().length, 3, said.join("\n"));
  });

  test(`${mode} import goes on when the item of the first row cannot be read`, async (t) => {
    const { pmRoot, file, said, run, table } = await tracker(t);
    const first = table.split("\n")[1]!, id = first.slice(0, first.indexOf(","));
    const [path] = globSync(`*/${id}.toon`, { cwd: pmRoot });
    writeFileSync(join(pmRoot, path!), "id: [broken");
    assert.equal((await run("csv import", { ...options, "dry-run": true }, file)).errors?.length ?? 0, 0, said.join("\n"));
    assert.ok(!said.some((line) => line.includes("looks like an export")), said.join("\n"));
    assert.ok(said.some((line) => line.includes("Would create 3")), said.join("\n"));
  });
}

test("inside a command the client of pm reads the item, and without one the SDK does", async (t) => {
  const { client, pmRoot, shed } = await tracker(t), read = t.mock.method(client, "get");
  const { created_at } = (await client.get(shed)).item;
  // With pm before 2026.11.23 another read inside a command waits for the end of the command.
  assert.deepEqual(await throughClient(client, () => readOrigin(pmRoot, shed)), { id: shed, created_at });
  assert.equal(read.mock.callCount(), 2);
  assert.deepEqual(await readOrigin(pmRoot, shed), { id: shed, created_at });
  assert.equal(await throughClient(client, () => readOrigin(pmRoot, "demo-nowhere")), undefined);
  assert.equal(read.mock.callCount(), 3);
});
