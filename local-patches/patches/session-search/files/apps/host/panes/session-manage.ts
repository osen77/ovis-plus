/**
 * Local patch: renames and deletes a stored session, by the tool that owns its files: `ccs` for Claude Code
 * (which also carries it to the synced devices), Codex itself for Codex. The other agents have no such way.
 */
import { spawn } from "node:child_process";
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { MAX_LABEL_CHARS } from "../../../packages/protocol/labels.ts";
import type { PaneInfo, TabInfo } from "../../../packages/protocol/runtime-api.ts";
import { isManagedAgent, paneOfSession, type ManagedAgent } from "../../../packages/protocol/session-search.ts";
import { paneRename, sessionSnapshot, tabRename } from "../herdr/client.ts";
import { defaultRoots, SessionSearchError, sessionFile, toolPath, type SessionRoots } from "./session-search.ts";

export interface ToolRun { code: number | null; text: string }
/** `until`: the tool reads `input` and is let go once a line of its answer holds this. */
export type RunTool = (tool: "ccs" | "codex", args: string[], talk?: { input: string; until: string }) => Promise<ToolRun>;

// a delete commits to the sync repository: it is never cut short while a person would still wait
const TOOL_LIMIT_MS = 90_000;
export const runTool: RunTool = async (tool, args, talk) => {
  const path = toolPath(), binary = Bun.which(tool, { PATH: path });
  if (binary === null) throw new SessionSearchError(`${tool}_missing`, `这台电脑没有安装 ${tool}`, 503);
  return new Promise((resolve, reject) => {
    // no shell: a title is only ever an argument
    const child = spawn(binary, args, { stdio: [talk ? "pipe" : "ignore", "pipe", "pipe"], env: { ...process.env, PATH: path, NO_COLOR: "1" } });
    let text = "";
    const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new SessionSearchError("timeout", `${tool} 没有及时完成，请刷新后确认结果`, 504)); }, TOOL_LIMIT_MS);
    const take = (chunk: Buffer): void => {
      if (text.length < 200_000) text += chunk.toString("utf8");
      if (talk && text.includes(talk.until)) child.stdin?.end();
    };
    child.stdout?.on("data", take);
    child.stderr?.on("data", take);
    child.stdin?.on("error", () => {});
    if (talk) child.stdin?.write(talk.input);
    child.on("error", () => { clearTimeout(timer); reject(new SessionSearchError(`${tool}_failed`, `${tool} 没有启动`)); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, text }); });
  });
};

const failed = (text: string, otherwise: string): SessionSearchError => {
  const line = text.replace(/\u001b\[[\d;]*m/g, "").split("\n").map((part) => part.trim()).find(Boolean) ?? "";
  return new SessionSearchError("tool_failed", line.replace(/^(错误|Error|ERROR)[:：]\s*/, "").slice(0, 300) || otherwise, 409);
};

/** One line, as long as a tab's name may be; "" when there is nothing left. */
export const cleanTitle = (value: unknown): string => typeof value !== "string" ? "" : value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_CHARS).trim();

export async function renameSession(agent: ManagedAgent, id: string, title: string, run: RunTool = runTool): Promise<void> {
  if (agent === "claude") {
    const { code, text } = await run("ccs", ["session", "rename", "-s", "claude", "--", id, title]);
    if (code !== 0) throw failed(text, "没有改成");
    return;
  }
  const asks = [{ id: 1, method: "initialize", params: { clientInfo: { name: "ovis", version: "0" } } }, { method: "initialized" }, { id: 2, method: "thread/name/set", params: { threadId: id, name: title } }];
  const { text } = await run("codex", ["app-server"], { input: asks.map((ask) => `${JSON.stringify(ask)}\n`).join(""), until: '"id":2' });
  for (const line of text.split("\n")) {
    let answer: { id?: unknown; result?: unknown; error?: { message?: string } };
    try { answer = JSON.parse(line); } catch { continue; }
    if (answer?.id !== 2) continue;
    if (answer.error) throw failed(answer.error.message ?? "", "Codex 没有改成");
    return;
  }
  throw new SessionSearchError("tool_failed", "Codex 没有确认改名", 409);
}

/** Claude writes one record per running process: a session in use outside herdr is found there. */
async function runningClaude(id: string, roots: SessionRoots): Promise<boolean> {
  const folder = join(roots.claude, "..", "sessions");
  for (const name of await readdir(folder).catch(() => [])) {
    if (!/^\d+\.json$/.test(name)) continue;
    try {
      const record = JSON.parse(await readFile(join(folder, name), "utf8")) as { pid?: unknown; sessionId?: unknown };
      if (record.sessionId !== id || typeof record.pid !== "number") continue;
      process.kill(record.pid, 0);
      return true;
    } catch { /* gone, or being written */ }
  }
  return false;
}

export async function deleteSession(agent: ManagedAgent, id: string, panes: readonly PaneInfo[], roots: SessionRoots, run: RunTool = runTool): Promise<void> {
  if (paneOfSession(panes, agent, id) !== undefined || (agent === "claude" && await runningClaude(id, roots))) throw new SessionSearchError("session_open", "这个会话正在使用，先关掉它再删除", 409);
  const file = await sessionFile(agent, id, roots);
  if (file === null) throw new SessionSearchError("not_found", "找不到这个会话的记录", 404);
  if (agent === "codex") {
    const { code, text } = await run("codex", ["delete", "--force", id]);
    if (code !== 0) throw failed(text, "Codex 没有删掉");
    return;
  }
  const { code, text } = await run("ccs", ["session", "delete", "-f", "-s", "claude", "--", id]);
  if (code === 0) return;
  // ccs deletes only where its sync is set up, and stops before it touches anything; without sync the files are all there is
  if (!/\bccs init\b/.test(text)) throw failed(text, "没有删掉");
  await rm(file);
  await rm(file.slice(0, -".jsonl".length), { recursive: true, force: true });
}

// ---- a tab's name is its session's title

type Snapshot = () => Promise<{ panes: readonly PaneInfo[]; tabs: readonly TabInfo[] }>;
export interface NameActs { snapshot: Snapshot; roots: SessionRoots; rename: typeof renameSession; tabRename: (id: string, label: string) => Promise<void>; paneRename: (id: string, label: string) => Promise<void> }
const nameActs = (): NameActs => ({ snapshot: sessionSnapshot, roots: defaultRoots(), rename: renameSession, tabRename, paneRename });
const local = (pane: PaneInfo): boolean => !pane.pane_id.includes("/");
const sessionOf = (pane: PaneInfo): { agent: ManagedAgent; id: string } | null => {
  const session = pane.agent_session;
  return session?.kind === "id" && session.value && isManagedAgent(session.agent) ? { agent: session.agent, id: session.value } : null;
};

/** Names given before the conversation has a file (a tab named, then its first message): tried again until it has. */
const waiting = new Map<string, { title: string; until: number }>();
const AGAIN_MS = 15_000, WAIT_MS = 3_600_000;
let timer: ReturnType<typeof setTimeout> | null = null;
const again = (): void => {
  if (timer !== null || waiting.size === 0) return;
  timer = setTimeout(() => { timer = null; void nameWaiting().finally(again); }, AGAIN_MS);
  timer.unref?.();
};
export async function nameWaiting(acts: NameActs = nameActs(), now = Date.now()): Promise<number> {
  if (waiting.size === 0) return 0;
  try {
    const { panes } = await acts.snapshot();
    for (const [paneId, asked] of [...waiting]) {
      const pane = panes.find((candidate) => candidate.pane_id === paneId);
      if (pane === undefined || now > asked.until) { waiting.delete(paneId); continue; }
      const session = sessionOf(pane);
      if (session === null || await sessionFile(session.agent, session.id, acts.roots) === null) continue;
      // a newer name given meanwhile stays in line
      if (waiting.get(paneId) === asked) waiting.delete(paneId);
      await acts.rename(session.agent, session.id, asked.title).catch(told);
    }
  } catch (error) { told(error); }
  return waiting.size;
}
const told = (error: unknown): void => console.warn(`[session-manage] the session kept its title: ${error instanceof Error ? error.message : String(error)}`);

/** After a tab or a pane was renamed: its one session takes the name. The rename itself never waits for this. */
export async function nameFollows(target: { tab: string } | { pane: string }, label: string, acts: NameActs = nameActs()): Promise<void> {
  const title = cleanTitle(label);
  if (title === "") return;
  try {
    const { panes } = await acts.snapshot();
    const named = panes.filter((pane) => local(pane) && ("tab" in target ? pane.tab_id === target.tab : pane.pane_id === target.pane));
    const agents = named.filter((pane) => pane.agent_session || pane.agent);
    // a split tab's name is no one session's
    if (agents.length !== 1 || !isManagedAgent(agents[0]!.agent_session?.agent ?? agents[0]!.agent)) return;
    waiting.set(agents[0]!.pane_id, { title, until: Date.now() + WAIT_MS });
    await nameWaiting(acts);
    again();
  } catch (error) { told(error); }
}

/** The other way round: a session renamed in the search, whose pane is open, shows the name on its tab as well. */
export async function nameOnTab(agent: ManagedAgent, id: string, title: string, acts: NameActs = nameActs()): Promise<boolean> {
  const { panes, tabs } = await acts.snapshot();
  const pane = paneOfSession(panes.filter(local), agent, id);
  if (pane === undefined) return false;
  waiting.delete(pane.pane_id);
  if (pane.label?.trim()) await acts.paneRename(pane.pane_id, title);
  if (tabs.find((tab) => tab.tab_id === pane.tab_id)?.pane_count === 1) await acts.tabRename(pane.tab_id, title);
  return true;
}
