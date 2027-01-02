import { AsyncLocalStorage } from "node:async_hooks";
import type { SpawnSyncReturns } from "node:child_process";
import { get, parseTags, preserveMutationStdinTokenFields, readSettings, resolveAuthorIdentity, type PmClient } from "@unbrained/pm-cli/sdk";
import type { CommandDefinition, CommandHandlerContext, ExtensionApi } from "@unbrained/pm-cli/sdk/authoring";
import { spawnPm } from "./running-pm.ts";

/** The client of the pm command that runs now. */
const running = new AsyncLocalStorage<PmClient>();

/** Let every {@link callPm} of a task use the client that pm hands to its command. Without one, each call starts a process. */
export function throughClient<T>(client: PmClient | undefined, task: () => T): T {
  return client === undefined ? task() : running.run(client, task);
}

/** Give the client of the running pm to every command that is registered. */
export function withRunningClient(api: ExtensionApi): ExtensionApi {
  return { ...api, registerCommand: ((command: CommandDefinition) => {
    const { run } = command;
    api.registerCommand({ ...command, run: (context: CommandHandlerContext) => throughClient(context.sdk?.client, () => run!(context)) });
  }) as ExtensionApi["registerCommand"] };
}

/** Resolve command attribution with the same option, environment and project precedence as pm. */
export async function invocationAuthor(ctx: CommandHandlerContext): Promise<string> {
  const settings = await readSettings(ctx.pm_root);
  // A host older than the supported ones passes no global options. The capability check after this names the remedy.
  const { global } = ctx as { global?: CommandHandlerContext["global"] };
  return resolveAuthorIdentity(global?.author, settings.author_default).author;
}

/** Options that take no value. */
const SWITCHES = new Set(["--json", "--full", "--clear-deps", "--clear-files", "--clear-docs", "--clear-tests"]);
/** Options whose values the SDK takes as a list. */
const LISTS = new Set(["--unset", "--dep"]);
/** Options that hold a list of tags in one text. */
const TAGS = new Set(["--add-tags", "--remove-tags"]);

/** Runs one pm command and gives its result in the shape of a process. */
export type PmCall = (args: string[], maxBuffer: number) => SpawnSyncReturns<string> | Promise<SpawnSyncReturns<string>>;

/** Read `--path <root> <command> [<id>] <options>` into what the client takes. */
export function readArguments(args: readonly string[]): { command: string; id: string; options: Record<string, unknown> } {
  const command = args[2]!, options: Record<string, unknown> = {};
  for (let index = command === "create" ? 3 : 4; index < args.length; index++) {
    const flag = args[index]!, name = flag.slice(2).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
    if (SWITCHES.has(flag)) options[name] = true;
    // The command line splits a list of tags; the client takes each tag by itself.
    else if (TAGS.has(flag)) options[name] = parseTags(args[++index]!);
    else if (LISTS.has(flag)) options[name] = [...(options[name] as string[] | undefined ?? []), args[++index]!];
    else options[name] = args[++index]!;
  }
  return { command, id: args[3]!, options };
}

/**
 * Run `pm create`, `update`, `close` or `get` with these arguments. Inside a pm command that happens in the same process
 * through its client, which takes a fraction of the time of a new process and keeps the author of the command. The result
 * has the shape of a process either way, so the callers judge both alike.
 */
export async function callPm(args: string[], maxBuffer: number): Promise<SpawnSyncReturns<string>> {
  const client = running.getStore();
  if (client === undefined) return spawnPm(args, { encoding: "utf-8", maxBuffer });
  // No process takes a NUL byte in an argument, so no field gets one here either.
  if (args.some((arg) => arg.includes("\0"))) throw new TypeError("a value with a NUL byte cannot be written");
  const { command, id, options } = readArguments(args);
  // A cell with a single dash is that text, and no request to read the standard input.
  preserveMutationStdinTokenFields(options, ["description", "body"]);
  const ended = (status: number, stdout: string, stderr: string): SpawnSyncReturns<string> => ({ pid: 0, output: [null, stdout, stderr], stdout, stderr, status, signal: null });
  try {
    if (command === "get") return ended(0, JSON.stringify(await client.get(id, options)), "");
    const { reason, json: _, ...changes } = options;
    const { item } = command === "create" ? await client.create(changes)
      : command === "close" ? await client.close(id, reason as string, changes) : await client.update(id, changes);
    return ended(0, JSON.stringify({ id: item.id, status: item.status }), "");
  } catch (error) {
    return ended(1, "", error instanceof Error ? error.message : String(error));
  }
}

/**
 * Read the id and the time of creation of an item, or nothing when it cannot be read. Inside a pm command its client does
 * it: before pm 2026.11.23 another read would wait for the extensions that the command holds, and so for its own end.
 */
export async function readOrigin(pmRoot: string, id: string): Promise<{ id: string; created_at?: string } | undefined> {
  const client = running.getStore(), options = { fields: "id,created_at" };
  try {
    return (await (client ? client.get(id, options) : get(id, options, { pmRoot }))).item;
  } catch {
    return undefined;
  }
}
