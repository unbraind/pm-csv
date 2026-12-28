/** Rows of a file that name each other keep their hierarchy and their blockers in another tracker. */
import "./support/isolated-environment.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createExtensionTestHarness } from "@unbrained/pm-cli/sdk/testing";
import extension from "../index.ts";
import { blockersCell, linkOrder, resolveLinks } from "../file-links.ts";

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

test("keys of another tool link rows, and an unknown blocker costs only itself", async (t) => {
  const { file, trackers: [pm] } = await trackers(t, "own");
  pm!.pm("create", "task", "here already", "--id", "here");
  writeFileSync(file, "Issue key,title,parent,blocked_by,Blocks this\nK-3,leaf,K-2,,K-9\nK-2,child,K-1,,\"K-1, own-here;K-9\"\nK-1,base,own-here,waiting for the customer,\nK-1,twin,,,\n");
  const said: string[] = [];
  t.mock.method(console, "error", (line: string) => { said.push(line); });
  assert.equal((await pm!.run("csv import", { map: "issue key=id,blocks this=blockers" }, file)).imported, 4);
  assert.deepEqual(pm!.relations(), { "here already": ["", "", ""], base: ["here already", "", "waiting for the customer"], twin: ["", "", ""], child: ["base", "base+here already", ""], leaf: ["child", "", ""] });
  assert.deepEqual(said.filter((line) => line.startsWith("Row")), [3, 2].map((row) => `Row ${row}: left out K-9 as blocker: neither a row of the file nor an item of the tracker`));
});

test("a keyed import adds only the blockers that an item lacks", async (t) => {
  const { file, trackers: [pm] } = await trackers(t, "own");
  writeFileSync(file, "key,title\na,A\n");
  await pm!.run("csv import", { key: "key" }, file);
  const id = pm!.pm("list", "--all").items[0]!.id;
  for (const title of ["one", "two"]) pm!.pm("create", "task", title, "--id", title);
  pm!.pm("update", id, "--dep", "id=own-one,kind=blocked_by");
  writeFileSync(file, "key,title,blockers\na,A,own-one own-two\n");
  for (let round = 0; round < 2; round++) {
    await pm!.run("csv import", { key: "key" }, file);
    assert.deepEqual(pm!.relations()["A"], ["", "one+two", ""]);
  }
});

test("a stream links a row to the rows above it", async (t) => {
  const { file, trackers: [pm] } = await trackers(t, "own");
  writeFileSync(file, "id,title,parent\n1,base,\n2,child,1\n3,early,4\n4,late,\n");
  await assert.rejects(pm!.run("csv import", { stream: true }, file), /imported 3, updated 0, skipped 1/);
  assert.deepEqual(pm!.relations(), { base: ["", "", ""], child: ["base", "", ""], late: ["", "", ""] });
});

test("rows follow the rows that they name, also in circles and in a very deep hierarchy", () => {
  const row = (id: string, parent?: string, blocked_by?: string, blockers?: string[]) => ({ id, parent, blocked_by, blockers });
  assert.deepEqual(linkOrder([row("a"), row("b"), row("")]), [0, 1, 2], "nothing to order");
  assert.deepEqual(linkOrder([row("a", "b", "c", ["d"]), row("b", "d"), row("c"), row("d", "gone")]), [3, 1, 2, 0]);
  assert.deepEqual(linkOrder([row("a", "b"), row("b", "a"), row("c", "c")]), [1, 0, 2]);
  const deep = Array.from({ length: 50_000 }, (_, n) => row(String(n), String(n + 1)));
  assert.deepEqual(linkOrder(deep).slice(0, 2), [49_999, 49_998]);
});

test("the tracker is read only for a row with blockers", () => {
  const items = new Map([["a", "pm-1"]]);
  let reads = 0;
  const tracker = () => { reads++; return new Map([["pm-1", []], ["pm-2", ["pm-1"]]]); };
  assert.deepEqual(resolveLinks({ parent: "a", blocked_by: "legal, sales" }, items, tracker), { row: { parent: "pm-1", blocked_by: "legal, sales" }, unknown: [] });
  assert.equal(reads, 0);
  assert.deepEqual(resolveLinks({ blocked_by: "a", blockers: ["a", "x", "pm-2"] }, items, tracker), { row: { parent: undefined, blocked_by: "pm-1", blockers: ["pm-2"] }, unknown: ["x"] });
  assert.deepEqual(resolveLinks({ blockers: ["a"] }, items, tracker, "pm-2").row, { parent: undefined, blocked_by: undefined });
  assert.deepEqual(resolveLinks({ blockers: ["a"] }, items, tracker, "pm-new").row.blockers, ["pm-1"]);
  assert.equal(blockersCell({ dependencies: null }), "");
  assert.equal(blockersCell({ dependencies: [{ id: "x-1", kind: "blocked_by" }, { id: "x-1", kind: "blocked_by" }, { id: "x-3", kind: "related" }, { kind: "blocked_by" }, { id: "x-2", kind: "blocked_by" }] }), "x-1,x-2");
});
