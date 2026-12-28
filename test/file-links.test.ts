/** Rows of a file that name each other keep their hierarchy and their blockers in another tracker. */
import "./support/isolated-environment.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createExtensionTestHarness } from "@unbrained/pm-cli/sdk/testing";
import extension, { readBlockers } from "../index.ts";
import { blockersOf } from "../file-links.ts";
import { describeTable, importNegotiatedTable } from "../table-schema.ts";

/** Real trackers with the extension; each has its own prefix, so that ids of one mean nothing in the other. */
async function trackers(t: TestContext, ...names: string[]) {
  const harness = await createExtensionTestHarness(extension, { name: "pm-csv", capabilities: ["commands", "importers", "schema"] });
  const dir = mkdtempSync(join(tmpdir(), "csv-file-links-")), file = join(dir, "table.csv");
  t.after(async () => { await harness.deactivate(); rmSync(dir, { recursive: true, force: true }); });
  return { file, trackers: names.map((name) => {
    const root = join(dir, name);
    /** Run the real pm and read its answer. */
    const pm = (...args: string[]) => {
      const { status, stdout, stderr } = spawnSync("pm", ["--pm-path", root, ...args, "--json"], { encoding: "utf8" });
      assert.equal(status, 0, stderr);
      return JSON.parse(stdout) as { items: Array<{ id: string }>; item: { id: string; title: string; parent?: string; blocked_by?: string; dependencies?: Array<{ id: string; kind: string }> } };
    };
    assert.equal(spawnSync("pm", ["--pm-path", root, "init", name, "--defaults"], { encoding: "utf8" }).status, 0);
    return {
      pm,
      root,
      run: async (command: string, options: Record<string, unknown>, ...args: string[]) =>
        (await harness.runCommand({ command, args, pmRoot: root, options })).result as { imported: number; updated: number; errors: string[] },
      /** Parent and blockers of every item by the titles. */
      relations: () => {
        const items = pm("list", "--all").items.map(({ id }) => pm("get", id, "--full").item);
        const title = (id: string) => items.find((item) => item.id === id)?.title ?? id;
        return Object.fromEntries(items.map(({ title: own, parent, blocked_by, dependencies }) => [own, [parent ? title(parent) : "", (dependencies ?? []).map(({ id }) => title(id)).sort().join("+"), blocked_by ? title(blocked_by) : ""]]));
      },
    };
  }) };
}

test("an export brings its hierarchy and all blockers into another tracker, and a second import changes nothing", async (t) => {
  const { file, trackers: [from, to] } = await trackers(t, "old", "new");
  // The export lists the newest item first, so every row comes before the one that it names.
  for (const title of ["base", "child", "leaf", "one", "two"]) from!.pm("create", "task", title, "--id", title);
  from!.pm("update", "old-child", "--parent", "old-base", "--dep", "id=old-one,kind=blocked_by", "--dep", "id=old-two,kind=blocked_by", "--dep", "id=old-base,kind=related");
  from!.pm("update", "old-leaf", "--parent", "old-child", "--blocked-by", "old-one");
  await from!.run("csv export", { output: file });
  const expected = { base: ["", "", ""], child: ["base", "one+two", ""], leaf: ["child", "one", "one"], one: ["", "", ""], two: ["", "", ""] };
  assert.deepEqual([(await to!.run("csv import", { key: "id" }, file)).imported, to!.relations()], [5, expected]);
  const { imported, updated, errors } = await to!.run("csv import", { key: "id" }, file);
  assert.deepEqual([imported, updated, errors, to!.relations()], [0, 5, [], expected]);
});

test("keys of another tool link rows, and every other value means what it meant before", async (t) => {
  const { file, trackers: [pm] } = await trackers(t, "own");
  pm!.pm("create", "task", "here already", "--id", "here");
  writeFileSync(file, "Issue key,title,parent,blocked_by,Blocks this\nK-3,leaf,K-2,,\nK-2,child,K-1,,\"K-1, own-here\"\nK-1,base,own-here,waiting for the customer,\nK-1,twin,,,\n");
  assert.equal((await pm!.run("csv import", { map: "issue key=id,blocks this=blockers" }, file)).imported, 4);
  assert.deepEqual(pm!.relations(), { "here already": ["", "", ""], base: ["here already", "", "waiting for the customer"], twin: ["", "", ""], child: ["base", "base+here already", ""], leaf: ["child", "", ""] });
});

for (const stream of [false, true]) {
  test(`${stream ? "a stream" : "an import"} links rows in any order, and a parent can wait for its child`, async (t) => {
    const { file, trackers: [pm] } = await trackers(t, "own");
    writeFileSync(file, (stream ? ",\n" : "") + "id,title,parent,blocked_by,blockers,status\n1,early,4,3,,closed\n2,waits,,,3 1,open\n3,child,2,,,open\n4,late,,,,open\n");
    assert.equal((await pm!.run("csv import", { stream }, file)).imported, 4);
    assert.deepEqual(pm!.relations(), { early: ["late", "child", "child"], waits: ["", "child+early", ""], child: ["waits", "", ""], late: ["", "", ""] });
  });
}

test("a relation that cannot be written costs only itself", async (t) => {
  const { file, trackers: [pm] } = await trackers(t, "own");
  writeFileSync(file, "id,title,parent,blockers,status\n1,one,2,\"4 5\",open\n2,two,1,,open\n3,three,3,,open\n4,four,,,open\n5,five,,,closed\n6,six,,gone,open\n");
  const said: string[] = [];
  t.mock.method(console, "error", (line: string) => { said.push(line); });
  await assert.rejects(pm!.run("csv import", { status: "open" }, file), /3 row error\(s\): imported 5, updated 0, skipped 1/);
  assert.deepEqual(pm!.relations(), { one: ["", "four", ""], two: ["one", "", ""], three: ["", "", ""], four: ["", "", ""], six: ["", "", ""] });
  const rows = said.filter((line) => line.startsWith("Row")).map((line) => line.split("\n")[0]!);
  assert.equal(rows[0], "Row 2: left out the relation to 5: that row was not imported");
  assert.deepEqual(rows.slice(1).map((line) => /^Row (\d): item own-\w+ was imported without (--\w+)/.exec(line)?.slice(1).join(" ")), ["2 --parent", "4 --parent", "7 --dep"]);
});

test("a keyed import adds only the blockers that an item lacks, and the last row of a key counts", async (t) => {
  const { file, trackers: [pm] } = await trackers(t, "own");
  writeFileSync(file, "key,title\na,A\n");
  await pm!.run("csv import", { key: "key" }, file);
  const id = pm!.pm("list", "--all").items[0]!.id;
  for (const title of ["one", "two"]) pm!.pm("create", "task", title, "--id", title);
  pm!.pm("update", id, "--dep", "id=own-one,kind=blocked_by");
  writeFileSync(file, "id,key,title,parent,blocked_by,blockers\n1,b,child,3,,\n2,a,First,,own-two,\n3,a,Last,,,own-one own-two\n");
  for (let round = 0; round < 2; round++) {
    await pm!.run("csv import", { key: "key" }, file);
    assert.deepEqual([pm!.relations()["Last"], pm!.relations()["child"]], [["", "one+two", "two"], ["Last", "", ""]]);
  }
});

test("a saved schema keeps the columns that link rows", async (t) => {
  const { trackers: [pm] } = await trackers(t, "own");
  const table = "Key,Name,Waits for\nK-1,first,K-2\nK-2,second,\n";
  const { schema } = await describeTable(pm!.root, table, { fieldMap: { key: "id", name: "title", "waits for": "blockers" } });
  assert.equal((await importNegotiatedTable(pm!.root, table, schema)).imported, 2);
  assert.deepEqual(pm!.relations(), { first: ["", "second", ""], second: ["", "", ""] });
});

test("only blockers with an id count, each one once, and an item that cannot be read has none", () => {
  assert.deepEqual(readBlockers("", "x-1", () => ({ status: 3, stdout: "", stderr: "not found", output: [], pid: 0, signal: null })), []);
  assert.deepEqual(blockersOf({ dependencies: null }), []);
  assert.deepEqual(blockersOf({ dependencies: [{ id: "x-1", kind: "blocked_by" }, { id: "x-1", kind: "blocked_by" }, { id: "x-3", kind: "related" }, { kind: "blocked_by" }, { id: "x-2", kind: "blocked_by" }] }), ["x-1", "x-2"]);
});
