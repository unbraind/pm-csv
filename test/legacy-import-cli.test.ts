import "./support/isolated-environment.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { getHistoryPath, readHistoryEntries } from "@unbrained/pm-cli/sdk";

/** Capture durable tracker files; host runtime read caches are disposable. */
function snapshot(root: string): Record<string, string> {
  return Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !join(entry.parentPath, entry.name).startsWith(join(root, "runtime") + "/"))
    .map((entry) => {
      const file = join(entry.parentPath, entry.name);
      return [file.slice(root.length), createHash("sha256").update(readFileSync(file)).digest("hex")];
    }));
}

/** Install the built extension in a plain project and expose the pinned host. */
function cliFixture() {
  const root = mkdtempSync(join(tmpdir(), "pm-csv-legacy-"));
  const repo = resolve(import.meta.dirname, "..");
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"), "dir");
  const tracker = join(root, ".agents/pm");
  const bin = join(root, "bin");
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, "node"));
  symlinkSync(resolve(repo, "node_modules/@unbrained/pm-cli/dist/cli.js"), join(bin, "pm"));
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: bin, HOME: root, GIT_CEILING_DIRECTORIES: dirname(root) };
  delete env.PM_PATH;
  delete env.PM_AUTHOR;
  /** Run the pinned host as a real process with no Git executable available. */
  function pm(args: string[], timeout = 60_000, author?: string) {
    const result = spawnSync(join(bin, "pm"), args, { cwd: root, env: { ...env, PM_AUTHOR: author }, encoding: "utf8", timeout });
    assert.equal(result.error, undefined);
    assert.equal(result.signal, null);
    assert.notEqual(result.status, null);
    return result;
  }
  try {
    const initialized = pm(["init", "demo", "--author", "agent-a", "--defaults", "--agent-guidance", "skip"]);
    assert.equal(initialized.status, 0, initialized.stderr);
    const extension = join(tracker, "extensions/pm-csv");
    mkdirSync(extension, { recursive: true });
    cpSync(join(repo, "dist"), join(extension, "dist"), { recursive: true });
    cpSync(join(repo, "manifest.json"), join(extension, "manifest.json"));
    return { root, tracker, pm };
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

test("legacy CSV CLI shares native input, flags, errors and dry-run without git", () => {
  const { root, tracker, pm } = cliFixture();
  try {
    writeFileSync(join(root, "tasks.csv"), "Summary;Status\nLegacy fixture;Open\n");
    const flags = ["tasks.csv", "--delimiter", ";", "--auto-map", "--key", "title", "--strict"];
    const before = snapshot(tracker);
    for (const command of [["csv", "import"], ["csv-import", "import"]]) {
      const help = pm([...command, "--help"]);
      assert.equal(help.status, 0, help.stderr);
      assert.match(help.stdout, /<file>/u);
      assert.match(help.stdout, /--dry-run/u);
      const missing = pm(command);
      assert.notEqual(missing.status, 0, missing.stdout + missing.stderr);
      const preview = pm([...command, ...flags, "--dry-run", "--json"]);
      assert.equal(preview.status, 0, preview.stdout + preview.stderr);
      assert.equal(JSON.parse(preview.stdout).wouldCreate, 1);
      assert.deepEqual(snapshot(tracker), before);
      const absent = pm([...command, "absent.csv"]);
      assert.notEqual(absent.status, 0, absent.stdout + absent.stderr);
      assert.deepEqual(snapshot(tracker), before);
    }
    const imported = pm(["csv-import", "import", ...flags, "--json"]);
    assert.equal(imported.status, 0, imported.stdout + imported.stderr);
    assert.equal(JSON.parse(imported.stdout).imported, 1);
    const repeated = pm(["csv", "import", ...flags, "--json"]);
    assert.equal(repeated.status, 0, repeated.stdout + repeated.stderr);
    assert.equal(JSON.parse(repeated.stdout).updated, 1);
    const items = pm(["list", "--all", "--full", "--json"]);
    assert.equal(items.status, 0, items.stderr);
    assert.match(items.stdout, /Legacy fixture/u);
    const after = snapshot(tracker);
    const preview = pm(["csv-import", "import", ...flags, "--dry-run", "--json"]);
    assert.equal(preview.status, 0, preview.stderr);
    assert.equal(JSON.parse(preview.stdout).wouldUpdate, 1);
    assert.deepEqual(snapshot(tracker), after);

    for (const command of [["csv", "import"], ["csv-import", "import"]]) {
      for (const stream of [false, true]) {
        const title = `Valid after failure ${command[0]} ${stream}`;
        writeFileSync(join(root, "partial.csv"), "title,priority,type\nLegacy fixture,99,Task\nLegacy fixture,2,Task\nInvalid,99,Task\n"
          + `${title},2,Task\nFiltered,2,Feature\n,2,Task\n`);
        const failed = pm([...command, "partial.csv", "--key", "title", "--type", "Task", "--json", ...(stream ? ["--stream"] : [])], 180_000);
        assert.equal(failed.status, 1, failed.stdout + failed.stderr);
        assert.match(failed.stderr, /Import completed with 2 row error\(s\): imported 1, updated 1, skipped 4 \(1 filtered out\)\./u);
        assert.match(failed.stderr, /Row 2: update failed/u);
        assert.match(failed.stderr, /Row 4: create failed/u);
        assert.doesNotMatch(failed.stdout, /"imported"/u, "failed imports must not emit a success receipt");
        const listed = pm(["list", "--all", "--full", "--json"]);
        assert.equal(listed.status, 0, listed.stderr);
        const rows = (JSON.parse(listed.stdout) as { items: Array<{ title: string; priority: number }> }).items;
        assert.ok(rows.some((item) => item.title === title), "valid rows after failures still import");
        assert.equal(rows.find((item) => item.title === "Legacy fixture")?.priority, 2);
        assert.ok(!rows.some((item) => item.title === "Invalid" || item.title === "Filtered"));
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CSV mutation commands use the same author precedence as pm create", async () => {
  const { root, tracker, pm } = cliFixture();
  /** Run a command and read its structured result. */
  function run(args: string[], author?: string) {
    const result = pm([...args, "--json"], 60_000, author);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return JSON.parse(result.stdout) as Record<string, unknown>;
  }
  try {
    const seed = run(["create", "--title", "Seed"]).id as string;
    for (const [title, options, author] of [
      ["Ordinary import", [], undefined],
      ["Atomic import", ["--atomic"], undefined],
      ["Admitted import", ["--atomic", "--admission"], undefined],
      ["Environment import", ["--atomic", "--admission"], "env-agent"],
      ["Explicit import", ["--atomic", "--admission", "--author", "flag-agent"], "env-agent"],
    ] as const) {
      writeFileSync(join(root, "items.csv"), `title\n${title}\n`);
      assert.equal(run(["csv", "import", "items.csv", ...options], author).imported, 1);
    }

    writeFileSync(join(root, "items.csv"), "title\nBundle import\n");
    assert.equal(run(["csv", "bundle", "items.csv", "--columns", "title", "--output", "bundle"]).imported, 1);
    writeFileSync(join(root, "joins.json"), JSON.stringify({ version: 1, tables: [
      { name: "tasks", key: "key", csv: "key,title\na,Join import\n", fields: { title: "title" }, references: [] },
    ] }));
    assert.equal(run(["csv", "join", "preview", "joins.json", "--output", "reviewed.json"]).saved, true);
    assert.equal(run(["csv", "join", "apply", "reviewed.json"]).applied, 1);

    run(["csv", "checkout", "--ids", seed, "--output", "planning.csv"]);
    const csv = join(root, "planning.csv");
    writeFileSync(csv, readFileSync(csv, "utf8").replace("Seed", "Edited seed"));
    assert.equal(run(["csv", "apply", "planning.csv"]).applied, 1);

    const items = run(["list", "--all", "--full"]).items as { id: string; title: string }[];
    const authors = Object.fromEntries(await Promise.all(items.map(async ({ id, title }) => {
      const entries = await readHistoryEntries(getHistoryPath(tracker, id), id);
      return [title, entries.at(-1)?.author];
    })));
    assert.deepEqual(authors, {
      "Ordinary import": "agent-a",
      "Atomic import": "agent-a",
      "Admitted import": "agent-a",
      "Environment import": "env-agent",
      "Explicit import": "flag-agent",
      "Bundle import": "agent-a",
      "Join import": "agent-a",
      "Edited seed": "agent-a",
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
