import { afterEach, describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { claudeProjectDir } from "../agents/claude/claude-store.ts";
import { HEAD_BYTES, listSessions, piSessionFolder } from "./session-history.ts";

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const CWD = "/work/project";

describe("session-history-titles", () => {
  const temps: string[] = [];
  const makeHome = () => {
    const dir = mkdtempSync(join(tmpdir(), "ovis-sh-titles-"));
    temps.push(dir);
    return dir;
  };
  afterEach(() => {
    while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
  });

  it("reads Claude tail customTitle/aiTitle/summary past 64 KiB and latest user message from history.jsonl", () => {
    const home = makeHome();
    const project = join(home, ".claude", "projects", claudeProjectDir(CWD));
    mkdirSync(project, { recursive: true });
    const filler = JSON.stringify({ type: "assistant", message: { role: "assistant", content: "x".repeat(HEAD_BYTES + 8192) } });
    // Session 1: customTitle + aiTitle + summary in tail, history.jsonl has slash cmd after real prompt + pasted content
    const s1 = [
      JSON.stringify({ type: "user", cwd: CWD, timestamp: "2026-10-01T09:00:00.000Z", message: { role: "user", content: "initial prompt 1" } }),
      filler,
      JSON.stringify({ type: "summary", summary: "Compaction summary" }),
      JSON.stringify({ type: "ai-title", aiTitle: "AI generated title", sessionId: ID(1) }),
      JSON.stringify({ type: "custom-title", customTitle: "User renamed title", sessionId: ID(1) }),
    ].join("\n") + "\n";
    writeFileSync(join(project, `${ID(1)}.jsonl`), s1);

    // Session 2: no history.jsonl entry, falls back to .jsonl tail user message (skipping isMeta/compact/slash)
    const s2 = [
      JSON.stringify({ type: "user", cwd: CWD, timestamp: "2026-10-02T09:00:00.000Z", message: { role: "user", content: "initial prompt 2" } }),
      filler,
      JSON.stringify({ type: "user", message: { role: "user", content: "<pasted_content id=\"1\">Latest tail question</pasted_content>" } }),
      JSON.stringify({ type: "user", isCompactSummary: true, message: { role: "user", content: "This session is being continued from a previous conversation" } }),
      JSON.stringify({ type: "user", message: { role: "user", content: "<task-notification>done</task-notification>" } }),
      JSON.stringify({ type: "ai-title", aiTitle: "Tail AI title", sessionId: ID(2) }),
    ].join("\n") + "\n";
    writeFileSync(join(project, `${ID(2)}.jsonl`), s2);

    const history = [
      JSON.stringify({ sessionId: ID(1), display: "older prompt", timestamp: 1000 }),
      JSON.stringify({
        sessionId: ID(1),
        display: "Fix this: [Pasted text #1 +3 lines]",
        pastedContents: { "1": { id: 1, type: "text", content: "actual pasted error" } },
        timestamp: 2000,
      }),
      JSON.stringify({ sessionId: ID(1), display: "/stats", timestamp: 3000 }),
    ].join("\n") + "\n";
    writeFileSync(join(home, ".claude", "history.jsonl"), history);

    const rows = listSessions("claude", CWD, { home, env: {} });
    const byId = new Map(rows.map((r) => [r.id, r as typeof r & { lastMessage?: string | null }]));
    expect(byId.get(ID(1))?.title).toBe("User renamed title");
    expect(byId.get(ID(1))?.firstMessage).toBe("initial prompt 1");
    expect(byId.get(ID(1))?.lastMessage).toBe("Fix this: actual pasted error");

    expect(byId.get(ID(2))?.title).toBe("Tail AI title");
    expect(byId.get(ID(2))?.firstMessage).toBe("initial prompt 2");
    expect(byId.get(ID(2))?.lastMessage).toBe("Latest tail question");
  });

  it("reads Codex session_index.jsonl title and rollout tail lastMessage", () => {
    const home = makeHome();
    const day = join(home, ".codex", "sessions", "2026", "10", "20");
    mkdirSync(day, { recursive: true });
    const filler = JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "y".repeat(HEAD_BYTES + 4096) } });
    const body = [
      JSON.stringify({ type: "session_meta", payload: { id: ID(3), cwd: CWD, timestamp: "2026-10-20T09:00:00.000Z", source: "cli" } }),
      JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "first codex ask" } }),
      filler,
      JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "latest codex ask" } }),
    ].join("\n") + "\n";
    writeFileSync(join(day, `rollout-2026-10-20T09-00-00-${ID(3)}.jsonl`), body);
    writeFileSync(join(home, ".codex", "session_index.jsonl"), `${JSON.stringify({ id: ID(3), thread_name: "Codex thread title" })}\n`);

    const rows = listSessions("codex", CWD, { home, env: {} });
    const found = rows[0] as (typeof rows)[number] & { lastMessage?: string | null };
    expect(found.title).toBe("Codex thread title");
    expect(found.firstMessage).toBe("first codex ask");
    expect(found.lastMessage).toBe("latest codex ask");

    const item = JSON.stringify({ type: "event_msg", payload: { type: "item_completed", item: { type: "UserMessage", content: [{ type: "text", text: "latest item ask" }] } } });
    writeFileSync(join(day, `rollout-2026-10-20T09-00-00-${ID(3)}.jsonl`), `${body}${item}\n`);
    expect(listSessions("codex", CWD, { home, env: {} })[0]).toMatchObject({ firstMessage: "first codex ask", lastMessage: "latest item ask" });
  });

  it("reads OMP tail session_info title and latest user message", () => {
    const home = makeHome();
    const dir = join(home, ".omp", "agent", "sessions", piSessionFolder(CWD));
    mkdirSync(dir, { recursive: true });
    const filler = JSON.stringify({ type: "message", message: { role: "assistant", content: "z".repeat(HEAD_BYTES + 4096) } });
    const body = [
      JSON.stringify({ type: "session", version: 3, id: ID(4), cwd: CWD, timestamp: "2026-10-20T09:00:00.000Z" }),
      JSON.stringify({ type: "message", message: { role: "user", content: "first omp ask" } }),
      filler,
      JSON.stringify({ type: "session_info", name: "OMP late title" }),
      JSON.stringify({ type: "message", message: { role: "user", content: "latest omp ask" } }),
    ].join("\n") + "\n";
    writeFileSync(join(dir, "session.jsonl"), body);

    const rows = listSessions("omp", CWD, { home, env: {} });
    const found = rows[0] as (typeof rows)[number] & { lastMessage?: string | null };
    expect(found.title).toBe("OMP late title");
    expect(found.firstMessage).toBe("first omp ask");
    expect(found.lastMessage).toBe("latest omp ask");
  });

  it("reads Agy latest USER_INPUT past 64 KiB", () => {
    const home = makeHome();
    const base = join(home, ".gemini", "antigravity-cli");
    const logs = join(base, "brain", ID(5), ".system_generated", "logs");
    mkdirSync(logs, { recursive: true });
    const db = new Database(join(base, "conversation_summaries.db"));
    db.exec("CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, last_modified_time TEXT, workspace_uris TEXT)");
    db.query("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?)").run(ID(5), "Agy Redesign", "2026-10-20T10:00:00.000Z", JSON.stringify([pathToFileURL(CWD).href]));
    db.close();

    const filler = JSON.stringify({ type: "GENERIC", content: "w".repeat(HEAD_BYTES + 4096) });
    const transcript = [
      JSON.stringify({ type: "USER_INPUT", created_at: "2026-10-20T09:00:00.000Z", content: "<USER_REQUEST>\nFirst agy prompt\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\ntime\n</ADDITIONAL_METADATA>" }),
      filler,
      JSON.stringify({ type: "USER_INPUT", created_at: "2026-10-20T09:30:00.000Z", content: "<USER_REQUEST>\nLatest agy prompt\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\ntime\n</ADDITIONAL_METADATA>" }),
    ].join("\n") + "\n";
    writeFileSync(join(logs, "transcript_full.jsonl"), transcript);

    const rows = listSessions("agy", CWD, { home, env: {} });
    const found = rows[0] as (typeof rows)[number] & { lastMessage?: string | null };
    expect(found.title).toBe("Agy Redesign");
    expect(found.firstMessage).toBe("First agy prompt");
    expect(found.lastMessage).toBe("Latest agy prompt");
  });
});
