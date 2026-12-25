/**
 * Local patch: what the session search reads. The lists come from `ccs session`; the preview is read
 * straight from the session's own file, a page at a time, so a file of hundreds of MB opens as fast as
 * a small one and never holds up the server (each read is short and awaited).
 */
import { spawn } from "node:child_process";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { open, readFile, type FileHandle } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { closeness, isSearchAgent, paneOfSession, saysWords, searchTerms, wholeTerms, type FoundSession, type SearchAgent, type SearchMessage, type SearchPage, type SearchTarget } from "../../../packages/protocol/session-search.ts";
import { codexIndexedNames } from "../agents/codex/codex-session-labels.ts";
import type { PaneInfo } from "../../../packages/protocol/runtime-api.ts";

export class SessionSearchError extends Error {
  constructor(readonly code: string, message: string, readonly status = 502) { super(message); }
}

// ---- ccs

const CCS_LIMIT_MS = 12_000;
const CCS_MAX_BYTES = 24 * 1024 * 1024;
const CCS_AT_ONCE = 3;
let running = 0;

/** A service starts with a short PATH. */
export const toolPath = (): string => [process.env["PATH"], ...[".local/bin", ".bun/bin"].map((folder) => join(homedir(), folder)), "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean).join(":");

export type RunCcs = (args: string[], signal?: AbortSignal) => Promise<unknown>;

export const runCcs: RunCcs = async (args, signal) => {
  const path = toolPath();
  const binary = Bun.which("ccs", { PATH: path });
  if (binary === null) throw new SessionSearchError("ccs_missing", "这台电脑没有安装 ccs，无法搜索会话", 503);
  if (running >= CCS_AT_ONCE) throw new SessionSearchError("busy", "搜索正忙，稍后再试", 503);
  running += 1;
  try {
    return await new Promise<unknown>((resolve, reject) => {
      // no shell: a query is only ever an argument
      const child = spawn(binary, ["session", ...args], { stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, PATH: path } });
      const chunks: Buffer[] = [];
      let bytes = 0;
      const stop = () => { child.kill("SIGKILL"); };
      const timer = setTimeout(() => { stop(); reject(new SessionSearchError("timeout", "搜索超时，请换个更具体的词", 504)); }, CCS_LIMIT_MS);
      const abort = () => { stop(); reject(new SessionSearchError("cancelled", "cancelled", 499)); };
      if (signal?.aborted) abort(); else signal?.addEventListener("abort", abort, { once: true });
      child.stdout.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > CCS_MAX_BYTES) { stop(); reject(new SessionSearchError("too_large", "搜索结果过大，请换个更具体的词")); } else chunks.push(chunk);
      });
      const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); };
      child.on("error", () => { done(); reject(new SessionSearchError("ccs_failed", "ccs 没有启动")); });
      child.on("close", () => {
        done();
        try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch { reject(new SessionSearchError("ccs_failed", "ccs 没有返回结果")); }
      });
    });
  } finally { running -= 1; }
};

type Loose = Record<string, unknown>;
const rows = (value: unknown, key: string): Loose[] => {
  const list = (value as Loose | null)?.[key];
  return Array.isArray(list) ? list.filter((item): item is Loose => typeof item === "object" && item !== null) : [];
};
const text = (value: unknown): string => typeof value === "string" ? value : "";

export const SESSION_FILE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

const PICTURE = /\[Image(?: #\d+|:[^\]]*)\]/g;
/** A pasted picture's path is not a title. */
export function cleanLine(value: string): string {
  return value.replace(PICTURE, " ").replace(/\[Image: .*$/, " ").replace(/<\/?[a-z][\w-]*(?:\s[^>]*)?>/gi, " ").replace(/(^|\s)@\/\S+/g, " ").replace(/\s+/g, " ").trim();
}

/** ccs lists a Codex session by its first words; the name given to it is in Codex's own index. */
async function named(sessions: FoundSession[], roots: SessionRoots | undefined): Promise<FoundSession[]> {
  if (roots === undefined || !sessions.some((session) => session.agent === "codex")) return sessions;
  const names = codexIndexedNames((await readFile(join(roots.codex, "session_index.jsonl"), "utf8").catch(() => "")).split("\n"));
  return sessions.map((session) => {
    const name = session.agent === "codex" ? cleanLine(names.get(session.id.toLowerCase()) ?? "").slice(0, 200) : "";
    return name === "" ? session : { ...session, title: name };
  });
}

function found(row: Loose, project: string, line: string): FoundSession | null {
  const id = text(row["session_id"]), agent = row["source"], at = Date.parse(text(row["last_activity"]));
  if (!SESSION_FILE_ID.test(id) || !isSearchAgent(agent) || Number.isNaN(at)) return null;
  const said = cleanLine(line);
  return { id, agent, title: cleanLine(text(row["title"])).slice(0, 200) || said.slice(0, 80) || "未命名会话", project, at, text: said.slice(0, 400) };
}

export async function recentSessions(ccs: RunCcs, roots?: SessionRoots, signal?: AbortSignal): Promise<FoundSession[]> {
  const projects = rows(await ccs(["overview", "--json", "--recent", "200", "--since", "30d"], signal), "projects");
  // a project whose folder is gone has nothing to resume in; a search still finds its sessions to read
  return named(projects.filter((project) => { const path = text(project["path"]); return path === "" || isFolder(path); }).flatMap((project) => rows(project, "recent_sessions").flatMap((row) => {
    const said = Array.isArray(row["recent_messages"]) ? row["recent_messages"].filter((item): item is string => typeof item === "string") : [];
    const session = found(row, text(project["name"]), said.map(cleanLine).filter((line) => line !== "" && !NOT_SAID.test(line)).at(-1) ?? "");
    return session === null ? [] : [session];
  })).sort((one, other) => other.at - one.at), roots);
}

const ENOUGH = 10;
/**
 * Sessions with a message that holds every word, then those that hold them all in different messages; when these are
 * few, those that hold most. A ccs that does not count the words (before 0.6.6) gives its partial hits only when there is nothing better.
 */
export function bestRows(listed: readonly Loose[], total: number): Loose[] {
  const seen = new Set<unknown>(), held = (row: Loose): number | null => typeof row["keywords_matched"] === "number" ? row["keywords_matched"] : null;
  const rowsOnce = listed.filter((row) => { const key = `${text(row["source"])}\0${text(row["session_id"])}`; return !seen.has(key) && !!seen.add(key); });
  const whole = rowsOnce.filter((row) => row["match_mode"] !== "or"), partial = rowsOnce.filter((row) => row["match_mode"] === "or");
  if (partial.some((row) => held(row) === null)) return whole.length > 0 ? whole : partial;
  const all = [...whole, ...partial.filter((row) => held(row)! >= total)];
  return all.length >= ENOUGH || total < 2 ? all : [...all, ...partial.filter((row) => held(row)! < total && held(row)! >= Math.max(1, Math.ceil(total * 0.6)))];
}


export async function findSessions(ccs: RunCcs, query: string, project: string | null, signal?: AbortSignal, roots?: SessionRoots): Promise<FoundSession[]> {
  const terms = searchTerms(query);
  if (terms.length === 0) return [];
  const answer = await ccs(["search", "--json", "-n", "120", ...(project === null ? [] : ["-p", project]), "--", ...terms], signal), asked = (answer as Loose | null)?.["keywords"], wholes = wholeTerms(query);
  return named(bestRows(rows(answer, "session_results"), Array.isArray(asked) ? asked.length : terms.length).flatMap((row) => {
    const snippets = rows(row, "matches").map((match) => text(match["snippet"]).replace(/^\.\.\.|\.\.\.$/g, ""));
    const best = snippets.find((snippet) => closeness(snippet, wholes) === 3) ?? snippets.find((snippet) => saysWords(snippet, terms)) ?? snippets.find((snippet) => terms.every((term) => snippet.toLowerCase().includes(term))) ?? snippets[0] ?? "";
    const session = found(row, text(row["project"]), best);
    return session === null ? [] : [session];
  }), roots);
}

// ---- where each agent keeps a session

export interface SessionRoots { claude: string; codex: string; omp: string }
export const defaultRoots = (): SessionRoots => ({
  claude: join(process.env["CLAUDE_CONFIG_DIR"] || join(homedir(), ".claude"), "projects"),
  codex: process.env["CODEX_HOME"] || join(homedir(), ".codex"),
  omp: join(homedir(), ".omp/agent/sessions"),
});

const paths = new Map<string, string>();
const folders = (root: string): string[] => { try { return readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() || entry.isSymbolicLink()).map((entry) => join(root, entry.name)); } catch { return []; } };

export async function sessionFile(agent: SearchAgent, id: string, roots: SessionRoots): Promise<string | null> {
  if (!SESSION_FILE_ID.test(id) || agent === "agy") return null;
  const key = `${roots[agent]}\0${id}`, known = paths.get(key);
  if (known !== undefined && existsSync(known)) return known;
  let file: string | null = null;
  if (agent === "claude") {
    // the same id can stand in two folders after a move: the one written last is the session
    file = folders(roots.claude).map((folder) => join(folder, `${id}.jsonl`)).filter((path) => existsSync(path))
      .sort((one, other) => statSync(other).mtimeMs - statSync(one).mtimeMs)[0] ?? null;
  } else {
    const bases = agent === "omp" ? [roots.omp] : [join(roots.codex, "sessions"), join(roots.codex, "archived_sessions")];
    for (const base of bases) {
      if (!existsSync(base)) continue;
      for await (const name of new Bun.Glob(agent === "omp" ? `*/*_${id}.jsonl` : `**/rollout-*-${id}.jsonl`).scan({ cwd: base })) { file = join(base, name); break; }
      if (file !== null) break;
    }
  }
  if (file !== null) { if (paths.size > 2000) paths.clear(); paths.set(key, file); }
  return file;
}

// ---- messages of a file

const NOISE = /<(system-reminder|local-command[\w-]*|command-[a-z]+|task-notification|environment_context|user_instructions|INSTRUCTIONS)\b[^>]*>[\s\S]*?<\/\1>/g;
const NOT_SAID = /^(# AGENTS\.md instructions|Base directory for this skill|\[Request interrupted|Caveat: The messages below)/;
const MAX_TEXT = 6000;

const parts = (content: unknown): string => typeof content === "string" ? content
  : Array.isArray(content) ? content.flatMap((part: Loose) => ["text", "input_text", "output_text"].includes(text(part?.["type"])) ? [text(part["text"])] : []).join("\n") : "";
const has = (line: Buffer, bytes: string): boolean => line.indexOf(bytes) >= 0;

/** What a line of the file says to a reader. Bytes are checked first: most lines are tool output and pictures. */
export function messageOf(agent: SearchAgent, line: Buffer): SearchMessage | null {
  if (line.length < 30) return null;
  if (agent === "claude" ? !has(line, '"type":"text"') && !has(line, '"content":"') : agent === "codex" ? !has(line, '"response_item"') || !has(line, '"message"') : !has(line, '"message"')) return null;
  let row: Loose;
  try { row = JSON.parse(line.toString("utf8")) as Loose; } catch { return null; }
  let body: Loose | undefined;
  if (agent === "claude") {
    if ((row["type"] !== "user" && row["type"] !== "assistant") || row["isSidechain"] || row["isMeta"] || row["isCompactSummary"]) return null;
    body = row["message"] as Loose | undefined;
  } else if (agent === "codex") {
    body = row["payload"] as Loose | undefined;
    if (row["type"] !== "response_item" || body?.["type"] !== "message") return null;
  } else {
    if (row["type"] !== "message") return null;
    body = row["message"] as Loose | undefined;
  }
  const role = body?.["role"];
  if (role !== "user" && role !== "assistant") return null;
  const said = parts(body?.["content"]).replace(NOISE, "").replace(PICTURE, "").trim();
  return said === "" || NOT_SAID.test(said) ? null : { role, text: said };
}

const NOTE_LEAD = 80, NOTE_CHARS = 360;
/** ccs also searches the commands an agent ran and Claude's summaries: a hit there is shown as a piece of it. */
function noteOf(agent: SearchAgent, line: Buffer, wanted: Wanted): SearchMessage | null {
  if (agent === "claude" ? !has(line, '"tool_use"') && !has(line, '"isCompactSummary":true') : agent === "omp" || (!has(line, '_call"') && !has(line, '"toolCall"'))) return null;
  let row: Loose;
  try { row = JSON.parse(line.toString("utf8")) as Loose; } catch { return null; }
  const strings: string[] = [];
  const collect = (value: unknown): void => { if (typeof value === "string") strings.push(value); else if (typeof value === "object" && value !== null) Object.values(value).forEach(collect); };
  if (agent === "codex") { const call = row["payload"] as Loose | undefined; collect(call?.["input"]); collect(call?.["arguments"]); }
  else {
    const content = (row["message"] as Loose | undefined)?.["content"];
    if (row["isCompactSummary"]) strings.push(parts(content));
    else if (row["type"] === "assistant" && !row["isSidechain"] && Array.isArray(content)) for (const part of content as Loose[]) if (part?.["type"] === "tool_use") collect(part["input"]);
  }
  const holding = strings.find((value) => wanted.near !== "" && squeeze(value).includes(wanted.near)) ?? strings.find((value) => wanted.terms.some((term) => value.toLowerCase().includes(term)));
  if (holding === undefined) return null;
  const lower = holding.toLowerCase(), at = Math.min(...wanted.terms.map((term) => lower.indexOf(term)).filter((place) => place >= 0));
  if (!Number.isFinite(at)) return null;
  const from = Math.max(0, at - NOTE_LEAD), to = from + NOTE_CHARS;
  return { role: "note", text: `${from > 0 ? "…" : ""}${holding.slice(from, to).trim()}${to < holding.length ? "…" : ""}` };
}

const STEP = 256 * 1024;
const SCAN_LIMIT = 64 * 1024 * 1024;
interface Line { start: number; end: number; bytes: Buffer }

async function readAt(file: FileHandle, start: number, length: number): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(length);
  let got = 0;
  while (got < length) {
    const { bytesRead } = await file.read(buffer, got, length - got, start + got);
    if (bytesRead === 0) break;
    got += bytesRead;
  }
  return buffer.subarray(0, got);
}

/** Whole lines before `end`, last first. */
async function* linesBefore(file: FileHandle, end: number): AsyncGenerator<Line> {
  let rest: Buffer[] = [], restEnd = end;
  for (let pos = end; pos > 0;) {
    const size = Math.min(pos, STEP);
    pos -= size;
    const chunk = await readAt(file, pos, size);
    let stop = chunk.length;
    for (let at = chunk.lastIndexOf(10); at >= 0; at = at > 0 ? chunk.lastIndexOf(10, at - 1) : -1) {
      const tail = chunk.subarray(at + 1, stop);
      const bytes = rest.length === 0 ? tail : Buffer.concat([tail, ...rest.reverse()]);
      rest = [];
      if (bytes.length > 0) yield { start: pos + at + 1, end: restEnd, bytes };
      stop = at;
      restEnd = pos + at;
    }
    if (stop > 0) rest.push(chunk.subarray(0, stop));
  }
  if (rest.length > 0) yield { start: 0, end: restEnd, bytes: Buffer.concat(rest.reverse()) };
}

/** Whole lines from `start` on. A last line without its newline is still being written and is left out. */
async function* linesAfter(file: FileHandle, start: number, size: number): AsyncGenerator<Line> {
  let rest: Buffer[] = [], lineStart = start;
  for (let pos = start; pos < size;) {
    const chunk = await readAt(file, pos, Math.min(size - pos, STEP));
    if (chunk.length === 0) return;
    let from = 0;
    for (let at = chunk.indexOf(10); at >= 0; at = chunk.indexOf(10, from)) {
      const head = chunk.subarray(from, at);
      const bytes = rest.length === 0 ? head : Buffer.concat([...rest, head]);
      rest = [];
      if (bytes.length > 0) yield { start: lineStart, end: pos + at, bytes };
      from = at + 1;
      lineStart = pos + from;
    }
    if (from < chunk.length) rest.push(chunk.subarray(from));
    pos += chunk.length;
  }
}

/** One message in the preview is cut, around the hit when there is one. */
function cut(message: SearchMessage, terms: readonly string[]): SearchMessage {
  if (message.text.length <= MAX_TEXT) return message;
  const lower = message.text.toLowerCase();
  const hit = message.hit ? Math.max(0, Math.min(...terms.map((term) => lower.indexOf(term)).filter((at) => at >= 0), message.text.length)) : 0;
  const from = hit > MAX_TEXT - 500 ? hit - 500 : 0, to = from + MAX_TEXT;
  return { ...message, text: `${from > 0 ? "…" : ""}${message.text.slice(from, to)}${to < message.text.length ? "…" : ""}` };
}

async function pageBefore(file: FileHandle, agent: SearchAgent, end: number, want: number): Promise<{ messages: SearchMessage[]; before: number | null }> {
  const messages: SearchMessage[] = [];
  let at = end;
  for await (const line of linesBefore(file, end)) {
    at = line.start;
    const message = messageOf(agent, line.bytes);
    if (message !== null) messages.push(message);
    if (messages.length >= want || end - at > SCAN_LIMIT) break;
  }
  return { messages: messages.reverse(), before: at > 0 && end > 0 && messages.length > 0 ? at : null };
}

async function pageAfter(file: FileHandle, agent: SearchAgent, start: number, size: number, want: number): Promise<{ messages: SearchMessage[]; after: number | null }> {
  const messages: SearchMessage[] = [];
  let at = start, full = false;
  for await (const line of linesAfter(file, start, size)) {
    at = line.end + 1;
    const message = messageOf(agent, line.bytes);
    if (message !== null) messages.push(message);
    if (messages.length >= want || at - start > SCAN_LIMIT) { full = true; break; }
  }
  return { messages, after: full && at < size && messages.length > 0 ? at : null };
}

const squeeze = (value: string): string => value.toLowerCase().replace(/\s+/g, "");
const byteText = (value: string): string => Buffer.from(value, "utf8").toString("latin1").toLowerCase();

interface Wanted { terms: string[]; near: string }
/** 3: the very text of the result's row; 2: every word; 1: some word; 0: none. A note (noteOf) comes after anything said. */
function score(message: SearchMessage, wanted: Wanted): number {
  const lower = message.text.toLowerCase();
  const held = wanted.terms.filter((term) => lower.includes(term)).length;
  if (held === 0) return 0;
  if (wanted.near !== "" && squeeze(lower).includes(wanted.near)) return 3;
  return held === wanted.terms.length ? 2 : 1;
}

async function findLine(file: FileHandle, agent: SearchAgent, size: number, wanted: Wanted): Promise<{ line: Line; message: SearchMessage } | null> {
  const needles = wanted.terms.map(byteText);
  let best: { line: Line; message: SearchMessage; score: number } | null = null;
  for await (const line of linesBefore(file, size)) {
    if (size - line.start > SCAN_LIMIT) break;
    const bytes = line.bytes.length > 2_000_000 ? "" : line.bytes.toString("latin1").toLowerCase();
    if (!needles.some((needle) => bytes.includes(needle))) continue;
    const spoken = messageOf(agent, line.bytes), message = spoken ?? noteOf(agent, line.bytes, wanted);
    if (message === null) continue;
    const full = score(message, wanted);
    const points = spoken !== null ? full : full === 3 ? 2.5 : full / 4;
    if (points > (best?.score ?? 0)) best = { line: { ...line, bytes: Buffer.alloc(0) }, message, score: points };
    if (points > 2 || (points === 2 && wanted.near === "")) break;
  }
  return best;
}

export interface PageAsk { agent: SearchAgent; id: string; before?: number; after?: number; query?: string; near?: string }
const PAGE = 12, AROUND = 6;
const wantedOf = (ask: PageAsk): Wanted => ({ terms: searchTerms(ask.query ?? ""), near: squeeze(ask.near ?? "").slice(0, 200) });

export async function sessionPage(ask: PageAsk, roots: SessionRoots, ccs: RunCcs, signal?: AbortSignal): Promise<SearchPage> {
  const wanted = wantedOf(ask);
  if (ask.agent === "agy") return listPage(await agyMessages(ask.id, ccs, signal), ask, wanted);
  const path = await sessionFile(ask.agent, ask.id, roots);
  if (path === null) throw new SessionSearchError("not_found", "找不到这个会话的记录", 404);
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const shown = (page: SearchPage): SearchPage => ({ ...page, messages: page.messages.map((message) => cut(message, wanted.terms)) });
    if (ask.before !== undefined) return shown({ ...await pageBefore(file, ask.agent, Math.min(ask.before, size), PAGE), after: null });
    if (ask.after !== undefined) return shown({ ...await pageAfter(file, ask.agent, Math.min(ask.after, size), size, PAGE), before: null });
    const hit = wanted.terms.length === 0 ? null : await findLine(file, ask.agent, size, wanted);
    if (hit === null) return shown({ ...await pageBefore(file, ask.agent, size, PAGE), after: null });
    const [older, newer] = await Promise.all([pageBefore(file, ask.agent, hit.line.start, AROUND), pageAfter(file, ask.agent, hit.line.end + 1, size, AROUND)]);
    return shown({ messages: [...older.messages, { ...hit.message, hit: true }, ...newer.messages], before: older.before, after: newer.after });
  } finally { await file.close(); }
}

// Antigravity keeps a database per session that ccs reads whole; its cursors are places in the list
const agyKept = new Map<string, { at: number; messages: Promise<SearchMessage[]> }>();
async function agyMessages(id: string, ccs: RunCcs, signal?: AbortSignal): Promise<SearchMessage[]> {
  const kept = agyKept.get(id);
  if (kept !== undefined && Date.now() - kept.at < 60_000) return kept.messages;
  const messages = ccs(["show", "--json", "--full", "-s", "agy", "--", id], signal).then((value) => rows(value, "messages").flatMap((row): SearchMessage[] => {
    const said = text(row["content"]).replace(NOISE, "").trim(), role = row["role"];
    return said === "" || (role !== "user" && role !== "assistant") ? [] : [{ role, text: said }];
  }));
  agyKept.set(id, { at: Date.now(), messages });
  if (agyKept.size > 8) agyKept.delete(agyKept.keys().next().value!);
  messages.catch(() => agyKept.delete(id));
  return messages;
}
export function listPage(all: readonly SearchMessage[], ask: PageAsk, wanted: Wanted): SearchPage {
  let from: number, to: number, hit = -1;
  if (ask.before !== undefined) { to = Math.min(ask.before, all.length); from = Math.max(0, to - PAGE); }
  else if (ask.after !== undefined) { from = Math.min(ask.after, all.length); to = Math.min(all.length, from + PAGE); }
  else {
    const points = wanted.terms.length === 0 ? [] : all.map((message) => score(message, wanted));
    const best = Math.max(0, ...points);
    hit = best === 0 ? -1 : points.lastIndexOf(best);
    from = hit < 0 ? Math.max(0, all.length - PAGE) : Math.max(0, hit - AROUND);
    to = hit < 0 ? all.length : Math.min(all.length, hit + AROUND + 1);
  }
  return {
    messages: all.slice(from, to).map((message, at) => cut(from + at === hit ? { ...message, hit: true } : message, wanted.terms)),
    before: ask.after === undefined && from > 0 ? from : null, after: ask.before === undefined && to < all.length ? to : null,
  };
}

// ---- where it opens

const real = (path: string): string => { try { return realpathSync(path); } catch { return path; } };
const isFolder = (path: string): boolean => { try { return statSync(path).isDirectory(); } catch { return false; } };
/** Claude's folder name for a path. */
const claudeFolder = (path: string): string => path.replace(/[^A-Za-z0-9]/g, "-");

async function filedFolders(path: string): Promise<string[]> {
  const file = await open(path, "r");
  try {
    const head = (await readAt(file, 0, Math.min((await file.stat()).size, 512 * 1024))).toString("utf8");
    return [...new Set([...head.matchAll(/"cwd":("(?:[^"\\]|\\.)*")/g)].flatMap((match) => { try { return [JSON.parse(match[1]!) as string]; } catch { return []; } }))];
  } finally { await file.close(); }
}

/** The folder the session was started in, which its agent needs to find it again; null when it is gone. */
export async function sessionFolder(agent: SearchAgent, id: string, roots: SessionRoots, ccs: RunCcs, signal?: AbortSignal): Promise<string | null> {
  const listed = async (): Promise<string[]> => rows(await ccs(["overview", "--json", "--recent", "1000", "--since", "3650d"], signal), "projects")
    .filter((project) => rows(project, "recent_sessions").some((row) => row["session_id"] === id)).map((project) => text(project["path"])).filter(Boolean);
  if (agent === "agy") return (await listed()).map(real).find(isFolder) ?? null;
  const path = await sessionFile(agent, id, roots);
  if (path === null) throw new SessionSearchError("not_found", "找不到这个会话的记录", 404);
  const said = await filedFolders(path);
  if (agent !== "claude") return said.slice(0, 1).map(real).find(isFolder) ?? null;
  const name = basename(join(path, ".."));
  const fits = (folder: string): boolean => isFolder(folder) && (claudeFolder(folder) === name || claudeFolder(real(folder)) === name);
  return (said.find(fits) ?? (await listed()).find(fits)) ?? null;
}

export async function sessionTarget(agent: SearchAgent, id: string, panes: readonly PaneInfo[], roots: SessionRoots, ccs: RunCcs, signal?: AbortSignal): Promise<SearchTarget> {
  const here = panes.filter((pane) => !pane.pane_id.includes("/"));
  const shown = paneOfSession(here, agent, id);
  if (shown !== undefined) return { pane_id: shown.pane_id, workspace_id: shown.workspace_id, cwd: null };
  const cwd = await sessionFolder(agent, id, roots, ccs, signal);
  if (cwd === null) throw new SessionSearchError("folder_gone", "这个会话原来的项目目录已经不在，没法恢复", 409);
  const folder = real(cwd), count = new Map<string, number>();
  for (const pane of here) if (pane.cwd && real(pane.cwd) === folder) count.set(pane.workspace_id, (count.get(pane.workspace_id) ?? 0) + 1);
  return { pane_id: null, workspace_id: [...count].sort((one, other) => other[1] - one[1])[0]?.[0] ?? null, cwd: folder };
}
