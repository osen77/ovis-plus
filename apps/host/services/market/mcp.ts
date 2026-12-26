/**
 * [local patch: skill-market] The market's MCP servers in OMP: entries in its own mcp.json, beside whatever the person has
 * there, with their names kept in ~/.config/ovis/market.json so only those are ever changed or removed.
 *
 * A server that runs on this PC is an npm package at one version. A new person's PC has no Node, and needs none: OMP is a
 * program made with Bun, which runs as Bun itself with BUN_BE_BUN set. The market names a package and never a command.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readJsonSync } from "../../platform/fs-json.ts";

export type McpServer = { type: "http"; url: string } | { type: "npm"; package: string; args: string[]; env: Record<string, string> };
export interface McpOffer { id: string; title: string; description: string; server: McpServer; key?: { env: string; label: string; url: string; hint?: string } }
type Entry = Record<string, unknown>;
interface Config { mcpServers?: Record<string, Entry>; disabledServers?: string[]; [name: string]: unknown }

/** a value OMP takes as it is: `!` would be a command to run, `$` a variable to look up */
export const KEY = /^[A-Za-z0-9._~+/=-]{8,512}$/;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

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

/** `private`: it may hold keys */
function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const to = existsSync(file) ? realpathSync(file) : file, staged = `${to}.${randomUUID()}.tmp`;
  writeFileSync(staged, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(staged, to);
}

const readNames = (record: string): string[] => {
  const names = readJsonSync<{ mcps?: unknown }>(record)?.mcps;
  return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [];
};

export interface McpFiles { config: string; record: string }
export const mcpFiles = (ompDir: string, configHome: string): McpFiles => ({ config: join(ompDir, "mcp.json"), record: join(configHome, "ovis", "market.json") });

/** Whether `entry` still runs what the market offers, wherever OMP itself is now. */
function current({ server }: McpOffer, entry: Entry): boolean {
  if (server.type === "http") return entry["url"] === server.url;
  const args = Array.isArray(entry["args"]) ? entry["args"] : [], env = isRecord(entry["env"]) ? entry["env"] : {};
  return isDeepStrictEqual(args.slice(-1 - server.args.length), [server.package, ...server.args])
    && Object.entries(server.env).every(([name, value]) => env[name] === value)
    && typeof entry["command"] === "string" && existsSync(entry["command"]);
}

export function mcpState(files: McpFiles, offer: McpOffer): "available" | "installed" | "outdated" | "own" {
  const entry = readConfig(files.config).mcpServers?.[offer.id];
  if (!isRecord(entry)) return "available";
  if (!readNames(files.record).includes(offer.id)) return "own";
  return current(offer, entry) ? "installed" : "outdated";
}

/** The key the person gave an installed server before, which an update keeps. */
export function savedKey(files: McpFiles, { id, key }: McpOffer): string | null {
  const env = readConfig(files.config).mcpServers?.[id]?.["env"];
  const value = key !== undefined && isRecord(env) ? env[key.env] : undefined;
  return typeof value === "string" && KEY.test(value) ? value : null;
}

/** What starts an npm package: OMP as Bun, else a Bun or an npx the person has. */
export interface Runner { command: string; args: string[]; env: Record<string, string> }
export async function findRunner(find: (program: string) => Promise<string | null>, version: (program: string, env: Record<string, string>) => Promise<string>): Promise<Runner | null> {
  const omp = await find("omp");
  const env = { BUN_BE_BUN: "1" };
  // an OMP that npm or Bun installed is a script, which answers with OMP's own version ("omp/19.8.14")
  if (omp !== null && /^\d+\.\d+\.\d+\S*$/.test((await version(omp, env)).trim())) return { command: omp, args: ["x"], env };
  const bun = await find("bun");
  if (bun !== null) return { command: bun, args: ["x"], env: {} };
  const npx = await find("npx");
  return npx === null ? null : { command: npx, args: ["-y"], env: {} };
}

export function mcpEntry(offer: McpOffer, runner: Runner | null, key: string | null): Entry {
  if (offer.server.type === "http") return { type: "http", url: offer.server.url };
  if (runner === null) throw new McpDidNotStart("nothing here runs npm packages");
  return { type: "stdio", command: runner.command, args: [...runner.args, offer.server.package, ...offer.server.args],
    env: { ...runner.env, ...offer.server.env, ...(offer.key !== undefined && key !== null ? { [offer.key.env]: key } : {}) }, timeout: 60_000 };
}

export function writeMcp(files: McpFiles, id: string, entry: Entry): void {
  const config = readConfig(files.config);
  // the name first: a stop between the two leaves a name with nothing behind it, not an entry nobody may remove
  writeJson(files.record, { mcps: [...new Set([...readNames(files.record), id])] });
  writeJson(files.config, { ...config, mcpServers: { ...config.mcpServers, [id]: entry },
    ...(Array.isArray(config.disabledServers) ? { disabledServers: config.disabledServers.filter((name) => name !== id) } : {}) });
}

export function removeMcp(files: McpFiles, id: string): void {
  const names = readNames(files.record);
  if (!names.includes(id)) return;
  const config = readConfig(files.config);
  if (config.mcpServers?.[id] !== undefined) {
    const { [id]: _gone, ...rest } = config.mcpServers;
    writeJson(files.config, { ...config, mcpServers: rest });
  }
  writeJson(files.record, { mcps: names.filter((name) => name !== id) });
}

const HELLO = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ovis", version: "1" } } });

/** Starts the server once and hears it answer, so what goes into OMP's config is known to run; a package is downloaded here, not in the first chat. */
export async function tryMcp(entry: Entry, { cwd, timeoutMs = 120_000 }: { cwd: string; timeoutMs?: number }): Promise<void> {
  if (entry["type"] === "http") {
    try {
      const answer = await fetch(String(entry["url"]), { method: "POST", body: HELLO, headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, signal: AbortSignal.timeout(20_000) });
      await answer.body?.cancel();
      if (!answer.ok) throw new Error(`it answered ${answer.status}`);
    } catch (error) { throw new McpDidNotStart(error instanceof Error ? error.message : String(error)); }
    return;
  }
  const child = Bun.spawn([String(entry["command"]), ...entry["args"] as string[]], { cwd, env: { ...process.env, ...entry["env"] as Record<string, string> }, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const late = setTimeout(() => child.kill(), timeoutMs);
  try {
    void child.stdin.write(`${HELLO}\n`);
    await child.stdin.flush();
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
