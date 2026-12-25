/** Keyed reimports of rows whose item has already ended, against the real pm CLI. */
import "./support/isolated-environment.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { createExtensionTestHarness } from "@unbrained/pm-cli/sdk/testing";
import extension from "../index.ts";

const closed = "Imported (source status: closed)", canceled = "Imported (source status: canceled)";
/** Status of the first import, status of the second one, and the close reason that must remain. */
const cases = [
  ["closed", "closed", closed],
  ["open", "canceled", canceled],
  ["closed", "canceled", canceled],
  ["canceled", "canceled", undefined],
  ["canceled", "closed", closed],
  ["closed", "open", undefined],
] as const;

for (const atomic of [false, true]) {
  test(`a repeated ${atomic ? "atomic" : "plain"} keyed import stores the status of the row, also for ended items`, async t => {
    const harness = await createExtensionTestHarness(extension, { name: "pm-csv", capabilities: ["commands", "importers", "schema"] });
    const root = mkdtempSync(join(tmpdir(), "csv-repeated-status-"));
    t.after(async () => { await harness.deactivate(); rmSync(root, { recursive: true, force: true }); });
    assert.equal(spawnSync("pm", ["init", "--defaults", "--path", root], { encoding: "utf8" }).status, 0);
    const file = join(root, "in.csv");
    const importRows = async (title: string, column: 0 | 1) => {
      writeFileSync(file, `title,status,key\n${cases.map((row, n) => `${title} ${n},${row[column]},k${n}\n`).join("")}`);
      const { result } = await harness.runCommand({ command: "csv import", args: [file], pmRoot: root, options: { key: "key", atomic } });
      const { imported, updated, errors } = result as { imported: number; updated: number; errors: string[] };
      return { imported, updated, errors };
    };
    const items = async () => (await new PmClient({ pmRoot: root }).listAllComplete()).items;

    assert.deepEqual(await importRows("First", 0), { imported: cases.length, updated: 0, errors: [] });
    const ids = (await items()).map(item => item.id).sort();
    assert.deepEqual(await importRows("Second", 1), { imported: 0, updated: cases.length, errors: [] });
    const after = await items();
    assert.deepEqual(after.map(item => item.id).sort(), ids);
    assert.deepEqual(after.sort((a, b) => a.title.localeCompare(b.title)).map(item => [item.title, item.status, item.close_reason]),
      cases.map((row, n) => [`Second ${n}`, row[1], row[2]]));
  });
}
