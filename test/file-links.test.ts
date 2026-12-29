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
import { blockersOf, chooseLinks, FileLinks, refusalReason, type OpenLink } from "../file-links.ts";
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
        (await harness.runCommand({ command, args, pmRoot: root, options })).result as { imported: number; updated: number; errors: string[]; relationsLeftOut: string[] },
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

for (const stream of [false, true]) {
  test(`a relation that ${stream ? "a stream" : "an import"} cannot write costs only itself`, async (t) => {
    const { file, trackers: [pm] } = await trackers(t, "own");
    writeFileSync(file, "id,title,parent,blockers,status\n1,one,2,\"4 5\",open\n2,two,1,,open\n3,three,3,,open\n4,four,,,open\n5,five,,,closed\n6,six,,gone,open\n");
    const { imported, skipped, errors, relationsLeftOut } = await pm!.run("csv import", { status: "open", stream }, file) as Awaited<ReturnType<NonNullable<typeof pm>["run"]>> & { skipped: number };
    assert.deepEqual([imported, skipped, errors], [5, 1, []]);
    assert.deepEqual(pm!.relations(), { one: ["", "four", ""], two: ["one", "", ""], three: ["", "", ""], four: ["", "", ""], six: ["", "", ""] });
    assert.deepEqual(relationsLeftOut.map((line) => line.replace(/ of own-\w+ /, " ").replace(/"own-\w+"/, "ID").slice(0, 60)), [
      "Row 2: blocker 5 was not written: that row was not imported", "Row 2: parent 2 was not written: Hierarchy mutation would create",
      "Row 4: parent 3 was not written: Parent item ID cannot be th", "Row 7: blocker gone was not written: Dependency target not fo",
    ].map((line) => line.slice(0, 60)));
    assert.ok(relationsLeftOut.every((line) => !line.includes("\n")));
  });
}

test("a repeated import turns a hierarchy around, and the last row of an item decides", async (t) => {
  const { file, trackers: [pm] } = await trackers(t, "own");
  writeFileSync(file, "id,title,parent\nA,a,B\nB,b,\nC,c,\n");
  await pm!.run("csv import", { key: "id" }, file);
  assert.deepEqual(pm!.relations(), { a: ["b", "", ""], b: ["", "", ""], c: ["", "", ""] });
  writeFileSync(file, "id,title,parent\nB,b,A\nA,a,C\nC,c,\n");
  assert.deepEqual([(await pm!.run("csv import", { key: "id" }, file)).relationsLeftOut, pm!.relations()], [[], { a: ["c", "", ""], b: ["a", "", ""], c: ["", "", ""] }]);
  // Two rows of one new item: the parent of the first waits for a row further down, the last one names another.
  writeFileSync(file, "id,key,title,parent,blocked_by\n1,k,First,2,2\n2,p,Parent,,\n3,q,Other,,\n4,k,Last,3,\n");
  await pm!.run("csv import", { key: "key" }, file);
  assert.deepEqual(pm!.relations()["Last"], ["Other", "Parent", "Parent"]);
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

test("two rows of one item: the last one decides, both block, and each relation knows its row", () => {
  const links = new FileLinks();
  for (const name of ["b", "c", "none"]) links.see(name);
  links.add(2, "b", "x-b", { blockers: [] }, false);
  links.add(3, "", "x-1", { parent: "p", blocked_by: "b", blockers: ["gone"] }, true);
  links.add(4, "", "x-1", { blocked_by: "the customer", blockers: ["gone"] }, true);
  links.add(5, "c", "x-c", { blockers: [] }, false);
  links.add(6, "", "x-1", { parent: "c", blocked_by: "c", blockers: [] }, true);
  links.add(7, "", "x-2", { parent: "none", blockers: [] }, true);
  links.add(8, "none", "x-none", { blockers: [] }, false);
  assert.deepEqual(links.open(), [
    { item: "x-1", links: [{ line: 3, option: "--dep", name: "b", value: "x-b" }, { line: 3, option: "--dep", name: "gone", value: "gone" }, { line: 6, option: "--parent", name: "c", value: "x-c" }, { line: 6, option: "--blocked-by", name: "c", value: "x-c" }] },
    { item: "x-2", links: [{ line: 7, option: "--parent", name: "none", value: "x-none" }] },
  ], "a row without relations is not kept");
});

test("a stream goes on after a value that no command can take", async (t) => {
  const { file, trackers: [pm] } = await trackers(t, "own");
  writeFileSync(file, "id,title,parent,blocked_by\n1,one,,a\0b\n2,two,1,\n");
  const { imported, relationsLeftOut } = await pm!.run("csv import", { stream: true }, file);
  assert.deepEqual([imported, relationsLeftOut.map((line) => line.replace(/ of own-\w+ /, " ").slice(0, 38)), pm!.relations()], [2, ["Row 2: blocked_by a\\0b was not written"], { one: ["", "", ""], two: ["one", "", ""] }]);
});

test("only blockers that an item lacks are written, and none when it cannot be read", () => {
  const link = (option: OpenLink["option"], value?: string): OpenLink => ({ line: 1, option, name: "n", value });
  const parent = link("--parent", "x-1"), reason = link("--blocked-by", "x-2"), [same, there, fresh, gone] = ["x-2", "x-3", "x-4", undefined].map((value) => link("--dep", value));
  assert.deepEqual(chooseLinks([parent, reason, same!, there!, fresh!, gone!], ["x-3"]), { write: [parent, reason, fresh], leftOut: [[gone, "that row was not imported"]] });
  assert.deepEqual(chooseLinks([parent, reason, same!, fresh!], undefined), { write: [parent, reason], leftOut: [[fresh, "the item could not be read"]] });
});

test("a reason is one line, whatever pm answers", () => {
  const reason = (status: number | null, stderr = "") => refusalReason({ status, stderr }, "pm update was ended");
  assert.equal(reason(0), undefined);
  assert.equal(reason(null), "pm update was ended; it may be there already");
  assert.equal(reason(2, "Error: Command failed\n\nWhat happened:\n  An item cannot be its own parent.\n\nWhy:\n  x\n"), "An item cannot be its own parent.");
  assert.equal(reason(134, "Error: out of memory\n at x\n"), "out of memory");
});

test("only blockers with an id count, each one once, and an item that cannot be read is no item without blockers", async () => {
  assert.equal(await readBlockers("", "x-1", () => ({ status: 3, stdout: "", stderr: "not found", output: [], pid: 0, signal: null })), undefined);
  assert.deepEqual(blockersOf({ dependencies: null }), []);
  assert.deepEqual(blockersOf({ dependencies: [{ id: "x-1", kind: "blocked_by" }, { id: "x-1", kind: "blocked_by" }, { id: "x-3", kind: "related" }, { kind: "blocked_by" }, { id: "x-2", kind: "blocked_by" }] }), ["x-1", "x-2"]);
});
