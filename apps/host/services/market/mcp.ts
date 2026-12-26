/**
 * [local patch: skill-market] The market's MCP servers, in OMP or in the Claude Code or Codex this PC has, whichever the
 * person picks: entries in its own settings, beside whatever the person has there, with their names kept in ~/.config/ovis/market.json so only
 * those are ever changed or removed. OMP's file is written here; the other two are in mcp-agents.ts.
 *
 * A server that runs on this PC is an npm package at one version. A new person's PC has no Node, and needs none: OMP is a
 * program made with Bun, which runs as Bun itself with BUN_BE_BUN set. The market names a package and never a command.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { MarketAgentId, MarketItem } from "../../../../packages/protocol/market.ts";
import { McpWantsSignIn } from "./sign-in.ts";
import { readJsonSync } from "../../platform/fs-json.ts";

/** `header`: where the key goes, after `prefix` */
export type McpServer = { type: "http"; url: string; header?: { name: string; prefix: string } } | { type: "npm"; package: string; args: string[]; env: Record<string, string> };
export interface McpOffer { id: string; title: string; description: string; server: McpServer; key?: { env?: string; label: string; url: string; hint?: string } }
export type Entry = Record<string, unknown>;
interface Config { mcpServers?: Record<string, Entry>; disabledServers?: string[]; [name: string]: unknown }

/** a value OMP takes as it is: `!` would be a command to run, `$` a variable to look up */
export const KEY = /^[A-Za-z0-9._~+/=-]{8,512}$/;
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export class McpConfigUnreadable extends Error {}
export class McpDidNotStart extends Error {}

function readConfig(file: string): Config {
  let text: string;
  try { text = readFileSync(file, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return {}; throw error; }
  let config: unknown;
  try { config = JSON.parse(text); } catch { throw new McpConfigUnreadable(file); }
  if (!isRecord(config) || (config["mcpServers"] !== undefined && !isRecord(config["mcpServers"]))) throw new McpConfigUnreadable(file);
  return config as Config;
}

/** Whole or not at all, and the person's alone: it may hold keys. */
export function writeWhole(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const to = existsSync(file) ? realpathSync(file) : file, staged = `${to}.${randomUUID()}.tmp`;
  writeFileSync(staged, text, { mode: 0o600 });
  renameSync(staged, to);
}

const writeJson = (file: string, value: unknown): void => writeWhole(file, `${JSON.stringify(value, null, 2)}\n`);

/** One coding agent's own settings. `read` throws McpConfigUnreadable; `list` is where the names the market put there are kept. */
export interface McpHome {
  readonly id: MarketAgentId;
  readonly name: string;
  readonly list: "mcps" | "claude" | "codex";
  readonly read: (id: string) => Entry | undefined;
  readonly write: (id: string, entry: Entry) => void | Promise<void>;
  readonly remove: (id: string) => void | Promise<void>;
  /** its own command for a server's sign-in; OMP has none (sign-in.ts) */
  readonly session?: { program: string; login: (id: string) => string[]; logout: (id: string) => string[] };
}

export function ompHome(ompDir: string): McpHome {
  const file = join(ompDir, "mcp.json");
  return {
    id: "omp", name: "OMP", list: "mcps",
    read: (id) => readConfig(file).mcpServers?.[id],
    write(id, entry) {
      const config = readConfig(file);
      writeJson(file, { ...config, mcpServers: { ...config.mcpServers, [id]: entry },
        ...(Array.isArray(config.disabledServers) ? { disabledServers: config.disabledServers.filter((name) => name !== id) } : {}) });
    },
    remove(id) {
      const config = readConfig(file);
      if (config.mcpServers?.[id] === undefined) return;
      const { [id]: _gone, ...rest } = config.mcpServers;
      writeJson(file, { ...config, mcpServers: rest });
    },
  };
}

export const recordFile = (configHome: string): string => join(configHome, "ovis", "market.json");
const readNames = (record: string, list: McpHome["list"]): string[] => {
  const names = readJsonSync<Record<string, unknown>>(record)?.[list];
  return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
};
function setNamed(record: string, list: McpHome["list"], id: string, named: boolean): void {
  const kept = readNames(record, list).filter((name) => name !== id), all = readJsonSync<Record<string, unknown>>(record);
  writeJson(record, { ...(isRecord(all) ? all : {}), [list]: named ? [...kept, id] : kept });
}

const headerOf = (entry: Entry, { name, prefix }: { name: string; prefix: string }): string | null => {
  const headers = entry["headers"], value = isRecord(headers) ? headers[name] : undefined;
  return typeof value === "string" && value.startsWith(prefix) ? value.slice(prefix.length) : null;
};

/** Whether `entry` still runs what the market offers, wherever OMP itself is now. */
function current({ server }: McpOffer, entry: Entry): boolean {
  if (server.type === "http") return entry["url"] === server.url && (server.header === undefined || headerOf(entry, server.header) !== null);
  const args = Array.isArray(entry["args"]) ? entry["args"] : [], env = isRecord(entry["env"]) ? entry["env"] : {};
  return isDeepStrictEqual(args.slice(-1 - server.args.length), [server.package, ...server.args])
    && Object.entries(server.env).every(([name, value]) => env[name] === value)
    && typeof entry["command"] === "string" && existsSync(entry["command"]);
}

export function stateIn(home: McpHome, record: string, offer: McpOffer): MarketItem["state"] {
  const entry = home.read(offer.id);
  if (!isRecord(entry)) return "available";
  return !readNames(record, home.list).includes(offer.id) ? "own" : current(offer, entry) ? "installed" : "outdated";
}

/** The servers of the market's that are in `home` still. */
export const namedIn = (home: McpHome, record: string): string[] => readNames(record, home.list).filter((id) => home.read(id) !== undefined);

/** The key the person gave before, for this agent or another. */
export function savedKey(homes: readonly McpHome[], record: string, { id, key, server }: McpOffer): string | null {
  if (key === undefined) return null;
  for (const home of homes) {
    if (!readNames(record, home.list).includes(id)) continue;
    let entry: Entry | undefined;
    try { entry = home.read(id); } catch { continue; }
    if (entry === undefined) continue;
    const env = entry["env"], value = server.type === "http" ? server.header === undefined ? null : headerOf(entry, server.header) : isRecord(env) && key.env !== undefined ? env[key.env] : null;
    if (typeof value === "string" && KEY.test(value)) return value;
  }
  return null;
}

/** What starts an npm package: OMP as Bun, else a Bun or an npx the person has. */
export interface Runner { command: string; args: string[]; env: Record<string, string> }
export type Run = (program: string, args: readonly string[], more?: { env?: Record<string, string>; stdin?: string }) => Promise<{ stdout: string; exitCode: number | null }>;
export async function findRunner(find: (program: string) => Promise<string | null>, run: Run): Promise<Runner | null> {
  const omp = await find("omp");
  const env = { BUN_BE_BUN: "1" };
  // an OMP that npm or Bun installed is a script, which answers with OMP's own version ("omp/19.8.14")
  if (omp !== null && /^\d+\.\d+\.\d+\S*$/.test((await run(omp, ["--version"], { env })).stdout.trim())) return { command: omp, args: ["x"], env };
  const bun = await find("bun");
  if (bun !== null) return { command: bun, args: ["x"], env: {} };
  const npx = await find("npx");
  return npx === null ? null : { command: npx, args: ["-y"], env: {} };
}

export function mcpEntry(offer: McpOffer, runner: Runner | null, key: string | null): Entry {
  if (offer.server.type === "http") {
    const { url, header } = offer.server;
    return { type: "http", url, ...(header === undefined || key === null ? {} : { headers: { [header.name]: header.prefix + key } }) };
  }
  if (runner === null) throw new McpDidNotStart("nothing here runs npm packages");
  return { type: "stdio", command: runner.command, args: [...runner.args, offer.server.package, ...offer.server.args],
    env: { ...runner.env, ...offer.server.env, ...(offer.key?.env !== undefined && key !== null ? { [offer.key.env]: key } : {}) }, timeout: 60_000 };
}

/** An entry with nothing in it to be known by: one that was signed in to, or is open to all. */
export const byAddress = (entry: Entry | undefined): string | null => typeof entry?.["url"] === "string" && entry["headers"] === undefined ? entry["url"] : null;

/** The name first: a stop between the two leaves a name with nothing behind it, not an entry nobody may remove. */
export async function putMcp(home: McpHome, record: string, id: string, entry: Entry): Promise<void> {
  const named = readNames(record, home.list).includes(id);
  setNamed(record, home.list, id, true);
  try { await home.write(id, entry); }
  catch (error) { if (!named && home.read(id) === undefined) setNamed(record, home.list, id, false); throw error; }
}

export async function takeMcp(home: McpHome, record: string, id: string): Promise<void> {
  if (!readNames(record, home.list).includes(id)) return;
  await home.remove(id);
  setNamed(record, home.list, id, false);
}

const HELLO = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ovis", version: "1" } } });

/** Starts the server once and hears it answer, so what goes into an agent's settings is known to run; a package is downloaded here, not in the first chat. */
export async function tryMcp(entry: Entry, { cwd, timeoutMs = 120_000 }: { cwd: string; timeoutMs?: number }): Promise<void> {
  if (entry["type"] === "http") {
    try {
      const answer = await fetch(String(entry["url"]), { method: "POST", body: HELLO, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...entry["headers"] as Record<string, string> | undefined }, signal: AbortSignal.timeout(20_000) });
      await answer.body?.cancel();
      if (answer.status === 401 && byAddress(entry) !== null) throw new McpWantsSignIn(answer.headers.get("www-authenticate") ?? "");
      if (!answer.ok) throw new Error(`it answered ${answer.status}`);
    } catch (error) { throw error instanceof McpWantsSignIn ? error : new McpDidNotStart(error instanceof Error ? error.message : String(error)); }
    return;
  }
  const child = Bun.spawn([String(entry["command"]), ...entry["args"] as string[]], { cwd, env: { ...process.env, ...entry["env"] as Record<string, string> }, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const late = setTimeout(() => child.kill(), timeoutMs);
  try {
    // one that ends at once may take its stdin with it, which is no answer either
    const ask = async (): Promise<void> => { void child.stdin.write(`${HELLO}\n`); await child.stdin.flush(); };
    await ask().catch(() => undefined);
    let text = "";
    for await (const chunk of child.stdout) {
      text += Buffer.from(chunk).toString("utf8");
      if (/"serverInfo"[\s\S]*\n/.test(text)) return;
      if (text.length > 1024 * 1024) break;
    }
    throw new McpDidNotStart("it did not answer");
  } finally {
    clearTimeout(late);
    child.kill();
  }
}
