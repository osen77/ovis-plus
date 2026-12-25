import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PaneInfo, TabInfo } from "../../../packages/protocol/runtime-api.ts";
import { handleSessionSearchRequest, type SessionSearchOptions } from "../routes/session-search-routes.ts";
import { cleanTitle, deleteSession, nameFollows, nameOnTab, nameWaiting, renameSession, type NameActs, type RunTool, type ToolRun } from "./session-manage.ts";
import { recentSessions, type SessionRoots } from "./session-search.ts";

const base = mkdtempSync(join(tmpdir(), "session-manage-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const roots: SessionRoots = { claude: join(base, "claude/projects"), codex: join(base, "codex"), omp: join(base, "omp") };
const CODEX = "01a23728-52ed-7ec0-b200-923158da343d", store = join(roots.claude, "-p");
mkdirSync(join(store), { recursive: true });
mkdirSync(join(base, "claude/sessions"), { recursive: true });
mkdirSync(join(roots.codex, "sessions/2026/12/01"), { recursive: true });
writeFileSync(join(roots.codex, `sessions/2026/12/01/rollout-2026-12-01T00-00-00-${CODEX}.jsonl`), "{}\n");
let made = 0;
const claude = (): { id: string; file: string } => {
  const id = `11111111-2222-4333-8444-${String(++made).padStart(12, "0")}`, file = join(store, `${id}.jsonl`);
  writeFileSync(file, "{}\n");
  return { id, file };
};
const tool = (answer: Partial<ToolRun> = {}) => {
  const calls: string[][] = [];
  const run: RunTool = async (name, args, talk) => { calls.push([name, ...args, ...(talk ? [talk.input] : [])]); return { code: 0, text: "", ...answer }; };
  return { run, calls };
};
const pane = (over: Partial<PaneInfo> & { session?: string; by?: string }): PaneInfo => ({ pane_id: "w:p1", tab_id: "w:t1", workspace_id: "w", agent: over.by ?? "claude", agent_session: over.session ? { agent: over.by ?? "claude", kind: "id", source: "hook", value: over.session } : null, ...over }) as unknown as PaneInfo;

describe("rename", () => {
  test("Claude's goes through ccs, whose refusal is told", async () => {
    const { run, calls } = tool();
    await renameSession("claude", "abcdefgh", "-r 新名", run);
    expect(calls).toEqual([["ccs", "session", "rename", "-s", "claude", "--", "abcdefgh", "-r 新名"]]);
    expect(renameSession("claude", "abcdefgh", "x", tool({ code: 1, text: "\u001b[31m错误: 找不到会话\u001b[0m\n" }).run)).rejects.toThrow(/^找不到会话$/);
  });
  test("Codex's is done only once Codex answers the request", async () => {
    const { run, calls } = tool({ text: '{"id":1,"result":{}}\n{"id":2,"result":{}}\n' });
    await renameSession("codex", CODEX, "新名", run);
    expect(calls[0]!.at(-1)).toContain(`"params":{"threadId":"${CODEX}","name":"新名"}`);
    expect(renameSession("codex", CODEX, "x", tool({ text: '{"id":2,"error":{"message":"no thread"}}\n' }).run)).rejects.toThrow("no thread");
    expect(renameSession("codex", CODEX, "x", tool({ text: '{"id":1,"result":{}}\n' }).run)).rejects.toThrow("没有确认");
  });
  test("a title is one line", () => {
    expect(cleanTitle("  a\n\tb\u0007 ")).toBe("a b");
    expect(cleanTitle("字".repeat(200))).toHaveLength(80);
    expect(cleanTitle(3)).toBe("");
  });
  test("the name given to a Codex session is the title listed", async () => {
    writeFileSync(join(roots.codex, "session_index.jsonl"), `{"id":"${CODEX}","thread_name":"旧"}\n{"id":"${CODEX}","thread_name":"新名"}\n`);
    const rows = [{ session_id: CODEX, source: "codex", last_activity: "2026-12-01T00:00:00Z", title: "第一句话", recent_messages: [] }];
    expect((await recentSessions(async () => ({ projects: [{ name: "p", path: "", recent_sessions: rows }] }), roots))[0]!.title).toBe("新名");
  });
});

describe("delete", () => {
  test("never one that is open in a pane, nor one a Claude outside herdr is running", async () => {
    const { run, calls } = tool(), { id } = claude();
    expect(deleteSession("claude", id, [pane({ session: id })], roots, run)).rejects.toThrow("正在使用");
    writeFileSync(join(base, `claude/sessions/${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id }));
    await expect(deleteSession("claude", id, [], roots, run)).rejects.toThrow("正在使用");
    rmSync(join(base, `claude/sessions/${process.pid}.json`));
    expect(calls).toEqual([]);
    await deleteSession("claude", id, [], roots, run);
    expect(calls).toEqual([["ccs", "session", "delete", "-f", "-s", "claude", "--", id]]);
  });
  test("without a ccs sync its files are removed here; any other refusal leaves them", async () => {
    const { id, file } = claude();
    mkdirSync(join(store, id));
    await expect(deleteSession("claude", id, [], roots, tool({ code: 1, text: "错误: 另一个同步正在进行" }).run)).rejects.toThrow("另一个同步正在进行");
    expect(existsSync(file)).toBe(true);
    await deleteSession("claude", id, [], roots, tool({ code: 1, text: "错误: 尚未初始化同步，请先运行 'ccs init'。" }).run);
    expect([existsSync(file), existsSync(join(store, id)), existsSync(store)]).toEqual([false, false, true]);
  });
  test("Codex deletes its own", async () => {
    const { run, calls } = tool();
    await deleteSession("codex", CODEX, [], roots, run);
    expect(calls).toEqual([["codex", "delete", "--force", CODEX]]);
    await expect(deleteSession("claude", "nosuchsession", [], roots, run)).rejects.toThrow("找不到");
  });
});

describe("a tab's name and its session's title", () => {
  const acts = (panes: PaneInfo[], tabs: Partial<TabInfo>[] = []) => {
    const done: string[][] = [];
    const all: NameActs = { roots, snapshot: async () => ({ panes, tabs: tabs as TabInfo[] }), rename: async (...asked) => { done.push(["title", ...asked.slice(0, 3) as string[]]); }, tabRename: async (...asked) => { done.push(["tab", ...asked]); }, paneRename: async (...asked) => { done.push(["pane", ...asked]); } };
    return { all, done, panes };
  };
  test("the tab's one session takes the name; a split tab's and another agent's do not", async () => {
    const one = claude().id, two = claude().id;
    const first = acts([pane({ session: one }), pane({ pane_id: "w:p2", tab_id: "w:t2", session: two })]);
    await nameFollows({ tab: "w:t1" }, "新名", first.all);
    expect(first.done).toEqual([["title", "claude", one, "新名"]]);
    const split = acts([pane({ session: one }), pane({ pane_id: "w:p2", session: two })]);
    await nameFollows({ tab: "w:t1" }, "新名", split.all);
    expect(split.done).toEqual([]);
    await nameFollows({ pane: "w:p2" }, "右边", split.all);
    expect(split.done).toEqual([["title", "claude", two, "右边"]]);
    const other = acts([pane({ by: "agy", session: "abcdefgh1" })]);
    await nameFollows({ tab: "w:t1" }, "新名", other.all);
    expect(other.done).toEqual([]);
  });
  test("a name given before the first message waits for the conversation", async () => {
    const early = acts([pane({ pane_id: "w:p9", tab_id: "w:t9" })]);
    await nameFollows({ tab: "w:t9" }, "先起名", early.all);
    expect(early.done).toEqual([]);
    const { id } = claude();
    early.panes[0] = pane({ pane_id: "w:p9", tab_id: "w:t9", session: id });
    expect(await nameWaiting(early.all)).toBe(0);
    expect(early.done).toEqual([["title", "claude", id, "先起名"]]);
  });
  test("a session renamed in the search is renamed on its tab", async () => {
    const { id } = claude();
    const open = acts([pane({ session: id, label: "旧" })], [{ tab_id: "w:t1", pane_count: 1 }]);
    expect(await nameOnTab("claude", id, "新名", open.all)).toBe(true);
    expect(open.done).toEqual([["pane", "w:p1", "新名"], ["tab", "w:t1", "新名"]]);
    expect(await nameOnTab("claude", claude().id, "新名", open.all)).toBe(false);
  });
});

test("the route: POST only, no watching device, and the next list is read anew", async () => {
  const { id } = claude(), { run } = tool();
  let reads = 0, changed = 0;
  const options: SessionSearchOptions = { readOnly: false, roots, tool: run, ccs: async () => { reads += 1; return { projects: [] }; }, snapshot: (async () => ({ panes: [], tabs: [] })) as never, onTab: async () => true, changed: () => { changed += 1; } };
  const ask = (part: string, body: unknown, over = {}) => { const url = new URL(`http://x/api/session-search/${part}`); return handleSessionSearchRequest(new Request(url, body === null ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), url, { ...options, ...over }).then((response) => response.status); };
  expect(await ask("recent", null)).toBe(200);
  expect(await ask("rename", { agent: "claude", id, title: "新名" })).toBe(200);
  expect(await ask("recent", null)).toBe(200);
  expect([reads, changed]).toEqual([2, 1]);
  expect(await ask("delete", { agent: "claude", id }, { readOnly: true })).toBe(403);
  expect(await ask("delete", null)).toBe(400);
  expect(await ask("rename", { agent: "claude", id, title: " " })).toBe(400);
  expect(await ask("delete", { agent: "agy", id })).toBe(400);
  expect(await ask("delete", { agent: "claude", id: "../../etc" })).toBe(400);
});
