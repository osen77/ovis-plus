/**
 * [local patch: skill-market] Where Claude Code and Codex keep a person's MCP servers.
 *
 * Claude Code rewrites its ~/.claude.json while it runs, so its own command changes it; the entry goes in on stdin, as a
 * key in the arguments could be read by any program. Codex's command would open a browser to sign in to a server that can
 * ask for one, so its config.toml is changed here: one table at the end, and nothing else in the file.
 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isRecord, McpConfigUnreadable, writeWhole, type Entry, type McpHome, type Run } from "./mcp.ts";

const readText = (file: string): string => {
  try { return readFileSync(file, "utf8"); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return ""; throw error; }
};
const session = (program: string): NonNullable<McpHome["session"]> => ({ program, login: (id) => ["mcp", "login", id], logout: (id) => ["mcp", "logout", id] });
/** What an entry is to an agent that has no use for OMP's `timeout`. */
const plain = ({ timeout: _omp, ...entry }: Entry): Entry => entry;

export function claudeHome(file: string, program: string, run: Run): McpHome {
  const read = (id: string): Entry | undefined => {
    const text = readText(file);
    let config: unknown;
    try { config = text === "" ? {} : JSON.parse(text); } catch { throw new McpConfigUnreadable(file); }
    const servers = isRecord(config) ? config["mcpServers"] ?? {} : null;
    if (!isRecord(servers)) throw new McpConfigUnreadable(file);
    return isRecord(servers[id]) ? servers[id] : undefined;
  };
  const remove = async (id: string): Promise<void> => {
    if (read(id) === undefined) return;
    await run(program, ["mcp", "remove", "-s", "user", id]);
    if (read(id) !== undefined) throw new Error("claude mcp remove left it there");
  };
  return {
    id: "claude", name: "Claude Code", list: "claude", read, remove, session: session(program),
    async write(id, entry) {
      const before = read(id);
      const add = (to: Entry) => run(program, ["mcp", "add-json", "-s", "user", id, "-"], { stdin: JSON.stringify(plain(to)) });
      // it takes no name twice
      await remove(id);
      await add(entry);
      if (read(id) !== undefined) return;
      if (before !== undefined) await add(before);
      throw new Error("claude mcp add-json did not add it");
    },
  };
}

const quoted = (value: unknown): string => JSON.stringify(String(value));
function table(id: string, entry: Entry): string {
  const args = Array.isArray(entry["args"]) ? entry["args"] : [];
  const inline = (name: string, values: unknown): string[] => !isRecord(values) || Object.keys(values).length === 0 ? []
    : [`${name} = { ${Object.entries(values).map(([key, value]) => `${key} = ${quoted(value)}`).join(", ")} }`];
  return [`[mcp_servers.${id}]`, ...(entry["type"] === "http" ? [`url = ${quoted(entry["url"])}`, ...inline("http_headers", entry["headers"])] : [
    `command = ${quoted(entry["command"])}`, `args = [${args.map(quoted).join(", ")}]`,
    ...inline("env", entry["env"]), "startup_timeout_sec = 60"])].join("\n") + "\n";
}

const HEADER = /^\s*\[\[?\s*([\w."'\s-]+?)\s*\]\]?\s*(#.*)?$/;
/** The file without the tables of `id`, its own (`[mcp_servers.x]`) and those under it (`[mcp_servers.x.env]`). */
function without(text: string, id: string): string {
  const mine = new RegExp(`^mcp_servers\\s*\\.\\s*["']?${id}["']?\\s*(\\.|$)`);
  const lines = text.split("\n"), kept: string[] = [];
  let inside = false, held: string[] = [];
  for (const line of lines) {
    const name = HEADER.exec(line)?.[1];
    if (name !== undefined) {
      // what stands right above the next table, a comment or an empty line, is not of the one that ends
      if (inside) kept.push(...held);
      inside = mine.test(name); held = [];
      if (inside && kept.at(-1)?.trim() === "") kept.pop();
    }
    if (!inside) kept.push(line);
    else if (/^\s*(#.*)?$/.test(line)) held.push(line);
    else held = [];
  }
  if (inside) kept.push(...held);
  return kept.join("\n");
}

export function codexHome(dir: string, program = "codex"): McpHome {
  const file = join(dir, "config.toml");
  const parse = (text: string): Record<string, unknown> => {
    let config: unknown;
    try { config = Bun.TOML.parse(text); } catch { throw new McpConfigUnreadable(file); }
    if (!isRecord(config) || (config["mcp_servers"] !== undefined && !isRecord(config["mcp_servers"]))) throw new McpConfigUnreadable(file);
    return config;
  };
  const servers = (config: Record<string, unknown>): Record<string, unknown> => config["mcp_servers"] as Record<string, unknown> | undefined ?? {};
  const read = (id: string): Entry | undefined => { const entry = servers(parse(readText(file)))[id]; return !isRecord(entry) ? undefined : entry["http_headers"] === undefined ? entry : { ...entry, headers: entry["http_headers"] }; };
  /** Only what parses to the same settings but for `id` is written. */
  const change = (id: string, entry: Entry | null): void => {
    const text = readText(file), rest = without(text, id);
    const next = entry === null ? rest : `${rest === "" || rest.endsWith("\n") ? rest : `${rest}\n`}${rest.trim() === "" ? "" : "\n"}${table(id, entry)}`;
    const others = (from: string): unknown => {
      const config = parse(from), { [id]: _this, ...left } = servers(config), { mcp_servers: _all, ...top } = config;
      return { top, left };
    };
    const now = servers(parse(next))[id];
    if (!isDeepStrictEqual(others(text), others(next)) || (now === undefined) !== (entry === null)) throw new McpConfigUnreadable(file);
    writeWhole(file, next);
  };
  return { id: "codex", name: "Codex", list: "codex", session: session(program), read, write: (id, entry) => change(id, entry), remove: (id) => { if (read(id) !== undefined) change(id, null); } };
}

export const isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
