/** A CSV in another encoding is refused before anything is written, and every supported encoding keeps each letter. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { createExtensionTestHarness } from "@unbrained/pm-cli/sdk/testing";
import { admitCSV } from "../admission.ts";
import extension from "../index.ts";
import { decodeText, EncodingError, textDecoder } from "../text-encoding.ts";

/** As Excel saves "CSV": Windows-1252, with a euro sign and curly quotes among the control codes of Latin-1. */
const windows = (text: string) => Buffer.from([...text].map((letter) => ({ "€": 0x80, "“": 0x93, "”": 0x94 })[letter] ?? letter.charCodeAt(0)));
const hint = /The file is not UTF-8 text\. Save it as UTF-8 \(in Excel: "CSV UTF-8"\), or name its encoding: --encoding latin1/;

/** A tracker, the commands of the package and the titles of all items. */
async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "csv-encoding-")), pmRoot = join(root, ".agents/pm");
  const client = new PmClient({ cwd: root, pmRoot, author: "encoding-test", noExtensions: true });
  await client.run("init", { prefix: "e" });
  const harness = await createExtensionTestHarness(extension, { name: "pm-csv", capabilities: ["commands", "importers", "schema"] });
  t.after(async () => { await harness.deactivate(); rmSync(root, { recursive: true, force: true }); });
  const run = async (command: string, file: string, options: Record<string, unknown> = {}) => (await harness.runCommand({ command, args: [file], options, pmRoot })).result;
  const titles = async () => (await client.listAllComplete()).items.map(({ title }) => title).sort();
  return { root, client, run, titles };
}

test("every way to import refuses a Windows file, also when the letter is far down, and writes nothing", async (t) => {
  const { root, run, titles } = await fixture(t);
  const file = join(root, "excel.csv");
  // The letter lies behind the first parts that a stream reads.
  const rows = Array.from({ length: 3_000 }, (_, row) => `Row ${row},${"x".repeat(40)}\n`).join("");
  for (const text of ["title\nGröße\n", `title,description\n${rows}Größe,last\n`]) {
    writeFileSync(file, windows(text));
    for (const options of [{}, { encoding: "utf8" }, { stream: true }, { "dry-run": true }, { atomic: true }]) {
      await assert.rejects(run("csv import", file, options), hint, JSON.stringify(options));
    }
    await assert.rejects(run("csv validate", file), hint);
    await assert.rejects(admitCSV(join(root, ".agents/pm"), file), hint);
  }
  assert.deepEqual(await titles(), []);
});

test("the named encoding keeps every letter, with and without streaming", async (t) => {
  const { root, run, titles } = await fixture(t);
  const file = join(root, "named.csv"), expected: string[] = [];
  for (const [encoding, encode] of [["latin1", windows], ["utf16le", (text: string) => Buffer.from(`\uFEFF${text}`, "utf16le")], ["utf-8", (text: string) => Buffer.from(`\uFEFF${text}`)]] as const) {
    for (const stream of [false, true]) {
      const title = `Größe “5 €” ${encoding} ${stream}`;
      writeFileSync(file, encode(`title\n${title}\n`));
      await run("csv import", file, { encoding, stream });
      expected.push(title);
    }
  }
  assert.deepEqual(await titles(), expected.sort());
  writeFileSync(file, Buffer.from("title\nx\n!", "latin1"));
  await assert.rejects(run("csv import", file, { encoding: "utf16le" }), /The file is not utf16le text\. Name its real encoding/);
});

test("a streamed pipe is read once, so the rows before a wrong letter stay", { skip: process.platform === "win32" }, async (t) => {
  const { root, run, titles } = await fixture(t);
  const pipe = join(root, "pipe"), source = join(root, "source.csv");
  execFileSync("mkfifo", [pipe]);
  /** Send bytes through the pipe while the import reads it. */
  const send = async (bytes: Buffer) => {
    writeFileSync(source, bytes);
    const writer = spawn("sh", ["-c", 'cat "$1" > "$2"', "sh", source, pipe]);
    try { await run("csv import", pipe, { stream: true }); }
    finally { writer.kill(); }
  };
  await send(Buffer.from("title\nGröße\n"));
  assert.deepEqual(await titles(), ["Größe"]);
  const rows = `Before\n${"\n".repeat(200_000)}`;
  await assert.rejects(send(windows(`title\n${rows}Maß\n`)), hint);
  assert.deepEqual(await titles(), ["Before", "Größe"]);
});

test("a strict import of a pipe is refused at once instead of waiting for ever", { skip: process.platform === "win32" }, async (t) => {
  const { root, run, titles } = await fixture(t);
  const pipe = join(root, "pipe");
  execFileSync("mkfifo", [pipe]);
  // Nobody writes into the pipe: the command must not even open it.
  for (const [source, stream] of [[pipe, false], [pipe, true], [root, true]] as const) {
    await assert.rejects(run("csv import", source, { strict: true, stream }), (error: Error) => error.message.startsWith(`--strict needs a regular file, because it reads the source twice, and ${source} is none.`));
  }
  assert.deepEqual(await titles(), []);
});

test("an edited checkout and the input of a bundle in another encoding are refused", async (t) => {
  const { root, client, run, titles } = await fixture(t);
  await client.create({ type: "Task", title: "Größe" });
  const file = join(root, "edit.csv");
  await run("csv checkout", "", { output: file });
  const text = readFileSync(file, "utf8");
  writeFileSync(file, windows(text.replace(/^\uFEFF/, "").replace("Größe", "Maß")));
  await assert.rejects(run("csv apply", file), /Save the edited CSV as UTF-8 \(in Excel: "CSV UTF-8"\) and run the command again; nothing was changed\./);
  assert.deepEqual(await titles(), ["Größe"]);
  const output = join(root, "bundle");
  await assert.rejects(run("csv bundle", file, { output, columns: "title" }), /Provide readable UTF-8 input/);
  assert.equal(existsSync(output), false);
});

test("letters that lie across two parts are decoded, and all 256 bytes of Windows-1252 keep their meaning", () => {
  const text = "ö€漢🌱";
  for (const [encoding, bytes] of [["utf-8", Buffer.from(text)], ["utf16le", Buffer.from(text, "utf16le")]] as const) {
    const decode = textDecoder(encoding);
    assert.equal([...bytes].map((byte) => decode(Uint8Array.of(byte))).join("") + decode(), text);
    const cut = textDecoder(encoding);
    cut(bytes.subarray(0, -1));
    assert.throws(() => cut(), EncodingError);
  }
  const all = decodeText(Uint8Array.from({ length: 256 }, (_, byte) => byte), "latin1");
  assert.equal(new Set(all).size, 256);
  assert.equal([...all].slice(0x80, 0xa0).join(""), "€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ");
  assert.deepEqual([all[0x41], all[0xf6], all[0xff]], ["A", "ö", "ÿ"]);
});
