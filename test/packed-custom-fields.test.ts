import "./support/isolated-environment.ts";
import assert from "node:assert/strict";
import { runCommand, scaledBudget, ACCEPTANCE_TOTAL_BUDGET_MS, ACCEPTANCE_CLEANUP_GRACE_MS } from "../scripts/acceptance-process.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { init, listAllComplete, update } from "@unbrained/pm-cli/sdk";
import { buildCsvExport, parseCSV } from "../index.ts";
import { packedScenarios } from "../scripts/packed-scenarios.ts";
import { join, resolve } from "node:path";
import test from "node:test";
import { assertCustomFieldExport, CUSTOM_FIELDS, CUSTOM_FIXTURES, reimportCustomFields, seedCustomFields } from "../scripts/packed-custom-fields.ts";

/** Build independent expected cells so corruptions exercise the acceptance oracle. */
function expectedTable(): string[][] {
  return [["title", ...CUSTOM_FIELDS.map(([column]) => column)], ...CUSTOM_FIXTURES.map(fixture =>
    [fixture.title, ...CUSTOM_FIELDS.map(([column]) => {
      const value = fixture[column];
      return Array.isArray(value) ? value.join(",") : String(value);
    })])];
}

test("custom export proof rejects missing, duplicate and corrupted columns and fixtures", () => {
  assertCustomFieldExport(expectedTable());
  assert.throws(() => assertCustomFieldExport([["title"], [CUSTOM_FIXTURES[0].title]]), /custom column/);
  for (let column = 1; column <= CUSTOM_FIELDS.length; column++) {
    const missing = expectedTable().map(row => row.filter((_, index) => index !== column));
    assert.throws(() => assertCustomFieldExport(missing), /custom column/);
    const duplicate = expectedTable().map(row => [...row, row[column]]);
    assert.throws(() => assertCustomFieldExport(duplicate), /custom column/);
    for (let row = 1; row <= CUSTOM_FIXTURES.length; row++) {
      const corrupted = expectedTable();
      corrupted[row][column] = "corrupt";
      assert.throws(() => assertCustomFieldExport(corrupted), /custom value/);
    }
  }
  const missing = expectedTable();
  missing.pop();
  assert.throws(() => assertCustomFieldExport(missing), /custom fixture/);
  const duplicate = expectedTable();
  duplicate.push(duplicate[1]);
  assert.throws(() => assertCustomFieldExport(duplicate), /custom fixture/);
});

// The packed run below uses a copy of these functions beside each installed host. Here they run with the SDK of this checkout.
test("custom fixtures reach a table and another tracker unchanged, and a difference is refused", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "csv-custom-")), source = join(root, "source"), target = join(root, "target");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await init("garden", { defaults: true, agentGuidance: "skip" }, { pmRoot: source });
  const columns = ["title", ...CUSTOM_FIELDS.map(([column]) => column)], ids = await seedCustomFields(source);
  /** The items of a tracker as pm itself lists them, in the order of their titles. */
  const stored = async (pmRoot: string) => {
    const { items } = await listAllComplete({}, { pmRoot });
    return items.map(item => ({ id: item.id, values: columns.map(column => (item as unknown as Record<string, unknown>)[column]) })).sort((a, b) => String(b.values[0]).localeCompare(String(a.values[0])));
  };
  const fixtures = CUSTOM_FIXTURES.map(fixture => columns.map(column => (fixture as Record<string, unknown>)[column]));
  assert.deepEqual(await stored(source), fixtures.map((values, index) => ({ id: ids[index], values })));
  const table = parseCSV(buildCsvExport(source, { columns, delimiter: "," }).csvText);
  await reimportCustomFields(source, target, table);
  assert.deepEqual((await stored(target)).map(({ values }) => values), fixtures);
  await update(ids[0]!, { title: "Renamed" }, { pmRoot: source });
  await assert.rejects(reimportCustomFields(source, join(root, "other"), table), /SDK roundtrip title/);
});

test("packed scenarios retain distinct hosts and deduplicate matching npm versions", () => {
  assert.deepEqual(packedScenarios("2026.11.5", "2026.11.5"), [
    { name: "npm-current", manager: "npm", hostVersion: "2026.11.5" },
    { name: "bun-current", manager: "bun", hostVersion: "2026.11.5" },
  ]);
  assert.deepEqual(packedScenarios("2026.11.6", "2026.11.5"), [
    { name: "npm-current", manager: "npm", hostVersion: "2026.11.6" },
    { name: "bun-current", manager: "bun", hostVersion: "2026.11.6" },
    { name: "npm-minimum", manager: "npm", hostVersion: "2026.11.5" },
  ]);
});

// Finite scenarios keep their assertions; scaled watchdogs also stop stalled installs.
// Installed hosts also exercise native rollback at every row position.
test("packed acceptance proves custom columns on every installed host", {
  timeout: scaledBudget(ACCEPTANCE_TOTAL_BUDGET_MS) + ACCEPTANCE_CLEANUP_GRACE_MS + 10_000,
}, async () => {
  const childEnvironment = { ...process.env };
  delete childEnvironment.PM_PATH;
  const result = await runCommand(process.execPath, ["scripts/accept-packed.ts"], {
    cwd: resolve(import.meta.dirname, ".."), env: childEnvironment,
    timeoutMs: scaledBudget(ACCEPTANCE_TOTAL_BUDGET_MS),
    terminationGraceMs: ACCEPTANCE_CLEANUP_GRACE_MS,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const output = JSON.parse(result.stdout) as { ok: boolean; receipts: Array<Record<string, unknown>> };
  assert.equal(output.ok, true);
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    devDependencies: Record<string, string>; peerDependencies: Record<string, string>;
  };
  const current = pkg.devDependencies["@unbrained/pm-cli"], minimum = pkg.peerDependencies["@unbrained/pm-cli"].replace(/^>=/, "");
  const npmVersions = output.receipts.filter(receipt => String(receipt.scenario).startsWith("npm-")).map(receipt => receipt.host_version);
  assert.deepEqual(npmVersions, [...new Set([current, minimum])]);
  assert.deepEqual(output.receipts.map(receipt => receipt.scenario), ["npm-current", "bun-current", ...(new Set([current, minimum]).size === 1 ? [] : ["npm-minimum"])]);
  for (const receipt of output.receipts) {
    assert.equal(receipt.custom_columns_exported, 6, String(receipt.scenario));
    assert.equal(receipt.custom_fields_sdk_roundtrip, true, String(receipt.scenario));
    assert.equal(receipt.scope_clear_aliases_replayed, true, String(receipt.scenario));
    assert.equal(receipt.native_reference_replayed, true, String(receipt.scenario));
    assert.equal(receipt.prototype_keys_checked, true, String(receipt.scenario));
    assert.equal(receipt.atomic_compensation, true, String(receipt.scenario));
    assert.equal(receipt.settings_snapshot_checked, true, String(receipt.scenario));
    assert.equal(receipt.native_identity_checked, true, String(receipt.scenario));
    assert.equal(receipt.journal_recovery_checked, true, String(receipt.scenario));
  }
});
