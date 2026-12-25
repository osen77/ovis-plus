import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PaneInfo } from "../../../packages/protocol/runtime-api.ts";
import { handleSessionSearchRequest } from "../routes/session-search-routes.ts";
import { bestRows, findSessions, listPage, messageOf, recentSessions, sessionPage, sessionTarget, type RunCcs, type SessionRoots } from "./session-search.ts";

const base = realpathSync(mkdtempSync(join(tmpdir(), "session-search-")));
afterAll(() => rmSync(base, { recursive: true, force: true }));
const roots: SessionRoots = { claude: join(base, "claude"), codex: join(base, "codex"), omp: join(base, "omp") };
const project = join(base, "project"), ID = "11111111-2222-4333-8444-555555555555", CODEX = "01a23728-52ed-7ec0-b200-923158da343d", OMP = "01a22527-d865-76d6-96da-9838a01c0d4e";
const line = (role: string, said: string, extra = {}) => JSON.stringify({ type: role, cwd: project, message: { role, content: [{ type: "text", text: said }] }, ...extra });
const tool = JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", content: "needle ".repeat(60_000) }] } });
mkdirSync(project);
const store = join(roots.claude, project.replace(/[^A-Za-z0-9]/g, "-"));
mkdirSync(store, { recursive: true });
const said = Array.from({ length: 90 }, (_, at) => at === 40 ? "消息 40 有 NEEDLE 和 目标" : `消息 ${at}`);
writeFileSync(join(store, `${ID}.jsonl`), said.flatMap((text, at) => [line(at % 2 ? "assistant" : "user", text), ...(at % 30 === 5 ? [tool] : [])]).join("\n") + `\n${line("user", "旁支", { isSidechain: true })}\n{"type":"assi`);
mkdirSync(join(roots.codex, "sessions/2026/12/01"), { recursive: true });
writeFileSync(join(roots.codex, `sessions/2026/12/01/rollout-2026-12-01T00-00-00-${CODEX}.jsonl`), [
  JSON.stringify({ type: "session_meta", payload: { cwd: project } }),
  JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions\n…" }] } }),
  JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "问 codex" }] } }),
  JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "codex 答" }] } }),
].join("\n") + "\n");
mkdirSync(join(roots.omp, "--project--"), { recursive: true });
writeFileSync(join(roots.omp, "--project--", `2026-11-29T02-34-58-021Z_${OMP}.jsonl`), `${JSON.stringify({ type: "session", cwd: project })}\n${JSON.stringify({ type: "message", message: { role: "user", content: [{ type: "text", text: "问 omp" }] } })}\n`);

const never: RunCcs = async () => ({ projects: [] });
const texts = (page: { messages: { text: string }[] }) => page.messages.map((message) => message.text);

describe("pages of a session file", () => {
  test("the newest page, then every older one, each message once", async () => {
    let page = await sessionPage({ agent: "claude", id: ID }, roots, never);
    expect(texts(page)).toEqual(said.slice(-12));
    expect(page.after).toBeNull();
    let all = texts(page);
    while (page.before !== null) { page = await sessionPage({ agent: "claude", id: ID, before: page.before }, roots, never); all = [...texts(page), ...all]; }
    expect(all).toEqual(said);
  });
  test("a hit is found whatever its case, not in tool output, and pages on both ways", async () => {
    let page = await sessionPage({ agent: "claude", id: ID, query: "needle 目标" }, roots, never);
    expect(texts(page)).toEqual(said.slice(34, 47));
    expect(page.messages.findIndex((message) => message.hit)).toBe(6);
    const later: string[] = [];
    while (page.after !== null) { page = await sessionPage({ agent: "claude", id: ID, after: page.after }, roots, never); later.push(...texts(page)); }
    expect(later).toEqual(said.slice(47));
  });
  test("the row's own words lead to its message among several hits", async () => {
    const page = await sessionPage({ agent: "claude", id: ID, query: "消息", near: "消息 17" }, roots, never);
    expect(page.messages.find((message) => message.hit)?.text).toBe("消息 17");
  });
  test("a hit only in a command or a summary is shown as a piece of it", async () => {
    const other = "22222222-2222-4333-8444-555555555555";
    writeFileSync(join(store, `${other}.jsonl`), [line("user", "开始"), JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", input: { command: `${"x".repeat(500)} 部署脚本 ${"y".repeat(500)}` } }] } }), line("assistant", "好了")].join("\n") + "\n");
    const page = await sessionPage({ agent: "claude", id: other, query: "部署脚本" }, roots, never);
    expect(page.messages.map((message) => message.role)).toEqual(["user", "note", "assistant"]);
    expect(page.messages[1]!.text.length).toBeLessThan(400);
    expect(page.messages[1]!.text).toContain("部署脚本");
  });
  test("codex and omp", async () => {
    expect(texts(await sessionPage({ agent: "codex", id: CODEX }, roots, never))).toEqual(["问 codex", "codex 答"]);
    expect(texts(await sessionPage({ agent: "omp", id: OMP }, roots, never))).toEqual(["问 omp"]);
  });
  test("a list from ccs pages by place", () => {
    const all = said.map((text) => ({ role: "user" as const, text })), none = { terms: [], near: "" };
    const page = listPage(all, { agent: "agy", id: ID }, none);
    expect([texts(page).length, page.before, page.after]).toEqual([12, 78, null]);
    expect(listPage(all, { agent: "agy", id: ID, before: 5 }, none).before).toBeNull();
    const hit = listPage(all, { agent: "agy", id: ID }, { terms: ["needle"], near: "" });
    expect([texts(hit)[6], hit.before, hit.after]).toEqual([said[40], 34, 47]);
  });
  test("a half-written or foreign line says nothing", () => {
    expect(messageOf("claude", Buffer.from('{"type":"user","message":{"content":"half'))).toBeNull();
    expect(messageOf("claude", Buffer.from(line("system", "x")))).toBeNull();
  });
});

describe("lists from ccs", () => {
  const row = (id: string, extra = {}) => ({ session_id: id, source: "claude", title: "T", last_activity: "2026-12-25T00:00:00Z", ...extra });
  test("recent sessions, newest first, agents that cannot be opened left out", async () => {
    const ccs: RunCcs = async () => ({ projects: [{ name: "p", recent_sessions: [row(ID, { recent_messages: ["一", "@/tmp/a.png 二"] }), row(CODEX, { source: "codex", last_activity: "2026-12-26T00:00:00Z" }), row(OMP, { source: "other" }), row("../../etc")] }] });
    const sessions = await recentSessions(ccs);
    expect(sessions.map((session) => [session.id, session.agent, session.text])).toEqual([[CODEX, "codex", ""], [ID, "claude", "二"]]);
  });
  test("a query is arguments after --, and part matches show only when nothing matches whole", async () => {
    let asked: string[] = [];
    const both: RunCcs = async (args) => { asked = args; return { session_results: [row(ID, { match_mode: "or" }), row(CODEX, { match_mode: "and", matches: [{ snippet: "...甲" }, { snippet: "...甲乙..." }] })] }; };
    const sessions = await findSessions(both, "--deep 甲", "名");
    expect(asked.slice(-5)).toEqual(["-p", "名", "--", "deep", "甲"]);
    expect(sessions.map((session) => session.id)).toEqual([CODEX]);
    expect(await findSessions(async () => ({ session_results: [row(ID, { match_mode: "or" })] }), "x y", null)).toHaveLength(1);
  });
});

describe("where a session opens", () => {
  const pane = (pane_id: string, workspace_id: string, extra: Partial<PaneInfo> = {}) => ({ pane_id, workspace_id, tab_id: "t", terminal_id: "t", focused: false, revision: 1, agent_status: "idle", ...extra }) as PaneInfo;
  test("the pane already showing it", async () => {
    const panes = [pane("p1", "w1"), pane("p2", "w2", { agent_session: { agent: "claude", kind: "id", value: ID } as never })];
    expect(await sessionTarget("claude", ID, panes, roots, never)).toEqual({ pane_id: "p2", workspace_id: "w2", cwd: null });
  });
  test("its folder, in the workspace on that folder or none", async () => {
    expect(await sessionTarget("claude", ID, [pane("p1", "w1", { cwd: "/" }), pane("p2", "w2", { cwd: project })], roots, never)).toEqual({ pane_id: null, workspace_id: "w2", cwd: project });
    expect(await sessionTarget("codex", CODEX, [], roots, never)).toEqual({ pane_id: null, workspace_id: null, cwd: project });
  });
  test("a folder that is gone is said, not replaced", async () => {
    const other = "99999999-2222-4333-8444-555555555555";
    mkdirSync(join(roots.claude, "-gone"), { recursive: true });
    writeFileSync(join(roots.claude, "-gone", `${other}.jsonl`), line("user", "hi", { cwd: project }) + "\n");
    await expect(sessionTarget("claude", other, [], roots, never)).rejects.toMatchObject({ code: "folder_gone" });
  });
});

describe("the route", () => {
  test("the list as last read is answered at once while a new one is read", async () => {
    let reads = 0, release = () => {};
    const slow: RunCcs = async () => { reads += 1; if (reads > 1) await new Promise<void>((resolve) => { release = resolve; }); return { projects: [] }; };
    const read = (query: string) => { const request = new Request(`http://x/api/session-search/recent${query}`); return handleSessionSearchRequest(request, new URL(request.url), { readOnly: false, ccs: slow, roots }).then((response) => response.json() as Promise<{ last?: true }>); };
    const clock = Date.now;
    try {
      expect((await read("?last=1")).last).toBeUndefined();
      Date.now = () => clock() + 10_000;
      expect((await read("?last=1")).last).toBe(true);
      const fresh = read("");
      release();
      expect((await fresh).last).toBeUndefined();
      expect(reads).toBe(2);
    } finally { Date.now = clock; }
  });
  const ask = (path: string, readOnly = false) => { const request = new Request(`http://x/api/session-search/${path}`); return handleSessionSearchRequest(request, new URL(request.url), { readOnly, ccs: never, roots, snapshot: (async () => ({ panes: [] })) as never }); };
  test("nothing for a watching device", async () => {
    for (const path of ["recent", "find?q=a", `page?agent=claude&id=${ID}`, `target?agent=claude&id=${ID}`]) expect((await ask(path, true)).status).toBe(403);
  });
  test("ids that name no file are refused, answers are never stored", async () => {
    expect((await ask(`page?agent=claude&id=${encodeURIComponent("../../secret")}`)).status).toBe(400);
    expect((await ask(`page?agent=claude&id=${"0".repeat(8)}-aaaa`)).status).toBe(404);
    const response = await ask(`page?agent=claude&id=${ID}`);
    expect([response.status, response.headers.get("cache-control")]).toEqual([200, "no-store"]);
  });
});

test("rows: every word in one message, then in several, and most of them only when these are few", () => {
  const row = (id: string, mode: string, held?: number) => ({ session_id: id, source: "claude", match_mode: mode, ...(held === undefined ? {} : { keywords_matched: held }) });
  const ids = (rows: Record<string, unknown>[]) => rows.map((one) => one["session_id"]);
  expect(ids(bestRows([row("a", "and", 3), row("a", "or", 3), row("b", "or", 3), row("c", "or", 2), row("d", "or", 1)], 3))).toEqual(["a", "b", "c"]);
  expect(ids(bestRows([...Array.from({ length: 10 }, (_, at) => row(`w${at}`, "and", 3)), row("c", "or", 2)], 3))).toHaveLength(10);
  // an older ccs does not say how many
  expect(ids(bestRows([row("a", "and"), row("b", "or")], 2))).toEqual(["a"]);
  expect(ids(bestRows([row("b", "or")], 2))).toEqual(["b"]);
});
