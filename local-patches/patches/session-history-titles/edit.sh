#!/bin/bash
set -euo pipefail
/usr/bin/python3 -I - <<'PY'
from pathlib import Path

def replace_once(text: str, old: str, new: str, label: str) -> str:
    count = text.count(old)
    if count != 1:
        raise SystemExit(f"session-history-titles: expected one {label}, found {count}")
    return text.replace(old, new, 1)

# 1. apps/host/panes/session-history.ts
sh_path = Path("apps/host/panes/session-history.ts")
sh = sh_path.read_text()

sh = replace_once(
    sh,
    r'''import type { PiLabel } from "../agents/pi/pi-session-label.ts";
''',
    r'''import type { PiLabel } from "../agents/pi/pi-session-label.ts";
import { AGY_TAIL_BYTES, claudeHistoryLastMessages, cleanClaudePrompt, grokLastUserMessage, isSlashPrompt } from "./session-history-tail.ts";
''',
    "session-history-tail import",
)

sh = replace_once(
    sh,
    'type Row = SessionHistoryRow;\n',
    'type Row = SessionHistoryRow & { lastMessage?: string | null };\n',
    "Row type",
)

sh = replace_once(
    sh,
    r'''fields: { title?: string | null; firstMessage?: string | null; startedAt?: string | null; updatedAt: string }): Row {
  const argv = agentDriver(agent).resume?.argv(id);
''',
    r'''fields: { title?: string | null; firstMessage?: string | null; lastMessage?: string | null; startedAt?: string | null; updatedAt: string }): Row {
  const argv = agentDriver(agent).resume?.argv(id);
  const lastMessage = clip(fields.lastMessage ?? null, MESSAGE_CHARS);
''',
    "row() helper 1",
)

sh = replace_once(
    sh,
    r'''    firstMessage: clip(fields.firstMessage ?? null, MESSAGE_CHARS),
    startedAt:''',
    r'''    firstMessage: clip(fields.firstMessage ?? null, MESSAGE_CHARS),
    ...(lastMessage !== null ? { lastMessage } : {}),
    startedAt:''',
    "row() helper 2",
)

sh = replace_once(
    sh,
    r'''  tailRecords(file: Found): Json[] {''',
    r'''  tailRecords(file: Found, max = TAIL_BYTES): Json[] {''',
    "tailRecords size 1",
)

sh = replace_once(
    sh,
    r'''tailLines(fd, size, TAIL_BYTES, this.tailReader)''',
    r'''tailLines(fd, size, max, this.tailReader)''',
    "tailRecords size 2",
)

sh = replace_once(
    sh,
    '''  let title: string | null = null;
  let firstMessage: string | null = null;
  for (const value of records) {
    if (value.type === "title") title = str(value.title) ?? title;
    else if (value.type === "session_info") title = str(value.name) ?? title;
    else if (firstMessage === null && value.type === "message") {
      const message = record(value.message);
      if (message.role === "user") firstMessage = textOf(message.content);
    }
  }
  return row(agent, id, { title, firstMessage, startedAt: iso(header.timestamp), updatedAt: new Date(file.mtimeMs).toISOString() });''',
    '''  let title: string | null = null;
  let firstMessage: string | null = null;
  let lastMessage: string | null = null;
  const absorb = (items: readonly Json[], captureFirst: boolean) => {
    for (const value of items) {
      if (value.type === "title") title = str(value.title) ?? title;
      else if (value.type === "session_info") title = str(value.name) ?? title;
      else if (value.type === "message") {
        const message = record(value.message);
        if (message.role === "user") {
          const text = textOf(message.content);
          if (text !== null) {
            if (captureFirst && firstMessage === null) firstMessage = text;
            lastMessage = text;
          }
        }
      }
    }
  };
  absorb(records, true);
  if (file.size > HEAD_BYTES) absorb(scan.tailRecords(file), false);
  return row(agent, id, { title, firstMessage, lastMessage: lastMessage ?? firstMessage, startedAt: iso(header.timestamp), updatedAt: new Date(file.mtimeMs).toISOString() });''',
    "piFamilyRow tail title & lastMessage",
)

sh = replace_once(
    sh,
    r'''  const absorbTitle = (value: Json) => {
''',
    r'''  let lastNonSlash: string | null = null;
  let lastAny: string | null = null;
  const absorbLast = (value: Json) => {
    if (value.type !== "user" || value.isMeta === true || value.isSidechain === true || value.isCompactSummary === true) return;
    const cleaned = cleanClaudePrompt(textOf(record(value.message).content));
    if (cleaned === null) return;
    lastAny = cleaned;
    if (!isSlashPrompt(cleaned)) lastNonSlash = cleaned;
  };
  const absorbTitle = (value: Json) => {
''',
    "claude lastMessage 1",
)

sh = replace_once(
    sh,
    r'''    absorbTitle(value);
    if (firstMessage === null''',
    r'''    absorbTitle(value);
    absorbLast(value);
    if (firstMessage === null''',
    "claude lastMessage 2",
)

sh = replace_once(
    sh,
    r'''for (const value of tail) absorbTitle(value);''',
    r'''for (const value of tail) { absorbTitle(value); absorbLast(value); }''',
    "claude lastMessage 3",
)

sh = replace_once(
    sh,
    r'''return row("claude", id, { title, firstMessage, startedAt,''',
    r'''return row("claude", id, { title, firstMessage, lastMessage: lastNonSlash ?? lastAny ?? firstMessage, startedAt,''',
    "claude lastMessage 4",
)

sh = replace_once(
    sh,
    r'''  const projects = join(env["CLAUDE_CONFIG_DIR"] || join(home, ".claude"), "projects");
''',
    r'''  const configDir = env["CLAUDE_CONFIG_DIR"] || join(home, ".claude");
  const projects = join(configDir, "projects");
''',
    "claude lastMessage 5",
)

sh = replace_once(
    sh,
    r'''  return rowsOf(files, (file) => claudeRow(scan, file, cwds, onlyNamed.has(file.real)));
''',
    r'''  const rows = rowsOf(files, (file) => claudeRow(scan, file, cwds, onlyNamed.has(file.real)));
  // Claude Code's own prompt log names the latest prompt even when a long answer pushed it out of the tail
  const latest = claudeHistoryLastMessages(configDir, new Set(rows.map((item) => item.id)));
  return rows.map((item) => {
    const lastMessage = clip(latest.get(item.id) ?? null, MESSAGE_CHARS);
    return lastMessage === null ? item : { ...item, lastMessage };
  });
''',
    "claude lastMessage 6",
)

sh = replace_once(
    sh,
    r'''  let firstMessage: string | null = null;
  for (const line of records) {
    try {
      const value = record(JSON.parse(line));
      const payload = record(value.payload);
      if (value.type === "event_msg" && payload.type === "user_message") { firstMessage = str(payload.message); break; }
    } catch { }
  }
  return row("codex", id, { firstMessage, startedAt,''',
    r'''  let firstMessage: string | null = null;
  let lastMessage: string | null = null;
  const absorb = (value: Json) => {
    if (value.type !== "event_msg") return;
    const payload = record(value.payload);
    const item = record(payload.item);
    // newer Codex records a prompt as a completed UserMessage item, with no user_message event
    if (payload.type === "user_message") lastMessage = str(payload.message) ?? lastMessage;
    else if (payload.type === "item_completed" && item.type === "UserMessage") lastMessage = textOf(item.content) ?? lastMessage;
  };
  let seenFirst = false;
  for (const line of records) {
    try {
      const value = record(JSON.parse(line));
      const payload = record(value.payload);
      if (!seenFirst && value.type === "event_msg" && payload.type === "user_message") { firstMessage = str(payload.message); seenFirst = true; }
      absorb(value);
    } catch { }
  }
  if (file.size > HEAD_BYTES) for (const value of scan.tailRecords(file)) absorb(value);
  return row("codex", id, { firstMessage, lastMessage: lastMessage ?? firstMessage, startedAt,''',
    "codex lastMessage",
)

sh = replace_once(
    sh,
    '''  let firstMessage: string | null = null;
  const updates = scan.file(join(dir, "updates.jsonl"));
  if (updates) {
    const chunks: string[] = [];
    for (const value of scan.records(updates)) {
      const update = record(record(value.params).update);
      if (update.sessionUpdate === "user_message_chunk") {
        const text = record(update.content).text;
        if (typeof text === "string") chunks.push(text);
      } else if (chunks.length > 0) break;
    }
    firstMessage = str(chunks.join(""));
  }
  const updatedAt = iso(summary.updated_at) ?? iso(summary.last_active_at) ?? new Date(summaryFile.mtimeMs).toISOString();
  return row("grok", id, { title: str(summary.generated_title) ?? str(summary.session_summary), firstMessage, startedAt: iso(summary.created_at), updatedAt });''',
    '''  let firstMessage: string | null = null;
  let lastMessage: string | null = null;
  const updates = scan.file(join(dir, "updates.jsonl"));
  if (updates) {
    const headRecords = scan.records(updates);
    const chunks: string[] = [];
    for (const value of headRecords) {
      const update = record(record(value.params).update);
      if (update.sessionUpdate === "user_message_chunk") {
        const text = record(update.content).text;
        if (typeof text === "string") chunks.push(text);
      } else if (chunks.length > 0) break;
    }
    firstMessage = str(chunks.join(""));
    const tailRecords = updates.size > HEAD_BYTES ? scan.tailRecords(updates) : [];
    lastMessage = grokLastUserMessage(tailRecords) ?? grokLastUserMessage(headRecords) ?? firstMessage;
  }
  const updatedAt = iso(summary.updated_at) ?? iso(summary.last_active_at) ?? new Date(summaryFile.mtimeMs).toISOString();
  return row("grok", id, { title: str(summary.generated_title) ?? str(summary.session_summary), firstMessage, lastMessage, startedAt: iso(summary.created_at), updatedAt });''',
    "grokRow lastMessage",
)

sh = replace_once(
    sh,
    r'''      const first = db.query<{ data: string | null }, [string]>(
        `SELECT CASE WHEN ${supportedRowSize(db)} <= ${4 * HEAD_BYTES} THEN data END AS data
         FROM session_message WHERE session_id = ? AND type = 'user' ORDER BY seq LIMIT 1`,
      );
      return sessions.map((session) => {
        let firstMessage: string | null = null;
        try { firstMessage = opencodePromptText(record(JSON.parse(first.get(session.id)?.data ?? "null"))); } catch { }
        return row("opencode", session.id, { title: session.title, firstMessage, ''',
    r'''      const first = db.query<{ data: string | null }, [string]>(
        `SELECT CASE WHEN ${supportedRowSize(db)} <= ${4 * HEAD_BYTES} THEN data END AS data
         FROM session_message WHERE session_id = ? AND type = 'user' ORDER BY seq LIMIT 1`,
      );
      const last = db.query<{ data: string | null }, [string]>(
        `SELECT CASE WHEN ${supportedRowSize(db)} <= ${4 * HEAD_BYTES} THEN data END AS data
         FROM session_message WHERE session_id = ? AND type = 'user' ORDER BY seq DESC LIMIT 1`,
      );
      return sessions.map((session) => {
        let firstMessage: string | null = null;
        let lastMessage: string | null = null;
        try { firstMessage = opencodePromptText(record(JSON.parse(first.get(session.id)?.data ?? "null"))); } catch { }
        try { lastMessage = opencodePromptText(record(JSON.parse(last.get(session.id)?.data ?? "null"))); } catch { }
        return row("opencode", session.id, { title: session.title, firstMessage, lastMessage: lastMessage ?? firstMessage, ''',
    "opencode v2 lastMessage",
)

sh = replace_once(
    sh,
    '''    const firstUser = hasParts ? db.query<{ id: string }, [string]>("SELECT id FROM message WHERE session_id = ? AND json_extract(data, '$.role') = 'user' ORDER BY time_created, id LIMIT 1") : null;
    const parts = hasParts ? db.query<{ data: string }, [string]>(`SELECT substr(data, 1, ${HEAD_BYTES}) AS data FROM part WHERE message_id = ? ORDER BY id LIMIT 8`) : null;
    return sessions.map((session) => {
      let firstMessage: string | null = null;
      const message = firstUser?.get(session.id);
      if (message && parts) {
        for (const part of parts.all(message.id)) {
          try {
            const value = record(JSON.parse(part.data));
            if (value.type === "text" && value.synthetic !== true && (firstMessage = str(value.text)) !== null) break;
          } catch { }
        }
      }
      return row("opencode", session.id, { title: session.title, firstMessage, startedAt: iso(session.created), updatedAt: iso(session.updated) ?? new Date(0).toISOString() });
    });''',
    '''    const firstUser = hasParts ? db.query<{ id: string }, [string]>("SELECT id FROM message WHERE session_id = ? AND json_extract(data, '$.role') = 'user' ORDER BY time_created, id LIMIT 1") : null;
    const lastUser = hasParts ? db.query<{ id: string }, [string]>("SELECT id FROM message WHERE session_id = ? AND json_extract(data, '$.role') = 'user' ORDER BY time_created DESC, id DESC LIMIT 1") : null;
    const parts = hasParts ? db.query<{ data: string }, [string]>(`SELECT substr(data, 1, ${HEAD_BYTES}) AS data FROM part WHERE message_id = ? ORDER BY id LIMIT 8`) : null;
    const readTextPart = (messageId: string | undefined): string | null => {
      if (!messageId || !parts) return null;
      for (const part of parts.all(messageId)) {
        try {
          const value = record(JSON.parse(part.data));
          const text = value.type === "text" && value.synthetic !== true ? str(value.text) : null;
          if (text !== null) return text;
        } catch { }
      }
      return null;
    };
    return sessions.map((session) => {
      const firstId = firstUser?.get(session.id)?.id;
      const lastId = lastUser?.get(session.id)?.id;
      const firstMessage = readTextPart(firstId);
      const lastMessage = lastId && lastId !== firstId ? (readTextPart(lastId) ?? firstMessage) : firstMessage;
      return row("opencode", session.id, { title: session.title, firstMessage, lastMessage, startedAt: iso(session.created), updatedAt: iso(session.updated) ?? new Date(0).toISOString() });
    });''',
    "opencode v1 lastMessage",
)

sh = replace_once(
    sh,
    '''    const first = tableExists(db, "messages")
      ? db.query<{ content: string | null }, [string]>(`SELECT substr(content, 1, ${HEAD_BYTES}) AS content FROM messages WHERE session_id = ? AND role = 'user' ORDER BY id LIMIT 1`)
      : null;
    return sessions.map((session) => row("hermes", session.id, {
      title: session.title,
      firstMessage: str(first?.get(session.id)?.content ?? null),
      startedAt: iso(session.started, "s"),
      updatedAt: iso(session.updated, "s") ?? new Date(0).toISOString(),
    }));''',
    '''    const hasMessages = tableExists(db, "messages");
    const first = hasMessages
      ? db.query<{ content: string | null }, [string]>(`SELECT substr(content, 1, ${HEAD_BYTES}) AS content FROM messages WHERE session_id = ? AND role = 'user' ORDER BY id LIMIT 1`)
      : null;
    const last = hasMessages
      ? db.query<{ content: string | null }, [string]>(`SELECT substr(content, 1, ${HEAD_BYTES}) AS content FROM messages WHERE session_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1`)
      : null;
    return sessions.map((session) => {
      const firstMessage = str(first?.get(session.id)?.content ?? null);
      const lastMessage = str(last?.get(session.id)?.content ?? null) ?? firstMessage;
      return row("hermes", session.id, {
        title: session.title,
        firstMessage,
        lastMessage,
        startedAt: iso(session.started, "s"),
        updatedAt: iso(session.updated, "s") ?? new Date(0).toISOString(),
      });
    });''',
    "hermes lastMessage",
)

sh = replace_once(
    sh,
    '''    const nodes = tableExists(db, "message_nodes")
      ? db.query<{ message: string | null }, [string]>(`SELECT substr(chat_message, 1, ${HEAD_BYTES}) AS message FROM message_nodes WHERE session_id = ? ORDER BY node_id LIMIT 16`)
      : null;
    return sessions.map((session) => {
      let firstMessage: string | null = null;
      for (const node of nodes?.all(session.id) ?? []) {
        try {
          const value = record(JSON.parse(node.message ?? "null"));
          if (value.role === "user" && (firstMessage = textOf(value.content)) !== null) break;
        } catch { }
      }
      return row("devin", session.id, { title: session.title, firstMessage, startedAt: iso(session.created, "s"), updatedAt: iso(session.updated, "s") ?? new Date(0).toISOString() });
    });''',
    '''    const hasNodes = tableExists(db, "message_nodes");
    const nodes = hasNodes
      ? db.query<{ message: string | null }, [string]>(`SELECT substr(chat_message, 1, ${HEAD_BYTES}) AS message FROM message_nodes WHERE session_id = ? ORDER BY node_id LIMIT 16`)
      : null;
    const tailNodes = hasNodes
      ? db.query<{ message: string | null }, [string]>(`SELECT substr(chat_message, 1, ${HEAD_BYTES}) AS message FROM message_nodes WHERE session_id = ? ORDER BY node_id DESC LIMIT 16`)
      : null;
    return sessions.map((session) => {
      let firstMessage: string | null = null;
      let lastMessage: string | null = null;
      for (const node of nodes?.all(session.id) ?? []) {
        try {
          const value = record(JSON.parse(node.message ?? "null"));
          if (value.role === "user" && (firstMessage = textOf(value.content)) !== null) break;
        } catch { }
      }
      for (const node of tailNodes?.all(session.id) ?? []) {
        try {
          const value = record(JSON.parse(node.message ?? "null"));
          if (value.role === "user" && (lastMessage = textOf(value.content)) !== null) break;
        } catch { }
      }
      return row("devin", session.id, { title: session.title, firstMessage, lastMessage: lastMessage ?? firstMessage, startedAt: iso(session.created, "s"), updatedAt: iso(session.updated, "s") ?? new Date(0).toISOString() });
    });''',
    "devin lastMessage",
)

sh = replace_once(
    sh,
    '''    let firstMessage: string | null = null;
    let startedAt: string | null = null;
    const file = scan && STORED_SESSION_ID.test(entry.id) ? scan.file(join(brain, entry.id, ".system_generated", "logs", "transcript_full.jsonl")) : null;
    if (scan && file) {
      for (const value of scan.records(file)) {
        startedAt ??= iso(value.created_at);
        if (value.type === "USER_INPUT" && typeof value.content === "string") { firstMessage = str(agyUserText(value.content)); break; }
      }
    }
    return row("agy", entry.id, { title: entry.title, firstMessage, startedAt, updatedAt: iso(entry.updated) ?? new Date(0).toISOString() });''',
    '''    let firstMessage: string | null = null;
    let lastMessage: string | null = null;
    let startedAt: string | null = null;
    const file = scan && STORED_SESSION_ID.test(entry.id) ? scan.file(join(brain, entry.id, ".system_generated", "logs", "transcript_full.jsonl")) : null;
    if (scan && file) {
      for (const value of scan.records(file)) {
        startedAt ??= iso(value.created_at);
        if (value.type === "USER_INPUT" && typeof value.content === "string") {
          const text = str(agyUserText(value.content));
          if (text !== null) {
            if (firstMessage === null) firstMessage = text;
            lastMessage = text;
          }
        }
      }
      if (file.size > HEAD_BYTES) {
        for (const value of scan.tailRecords(file, AGY_TAIL_BYTES)) {
          if (value.type === "USER_INPUT" && typeof value.content === "string") {
            const text = str(agyUserText(value.content));
            if (text !== null) lastMessage = text;
          }
        }
      }
    }
    return row("agy", entry.id, { title: entry.title, firstMessage, lastMessage: lastMessage ?? firstMessage, startedAt, updatedAt: iso(entry.updated) ?? new Date(0).toISOString() });''',
    "agy lastMessage",
)

sh_path.write_text(sh)

# 2. apps/web/src/components/SessionHistory.tsx
ui_path = Path("apps/web/src/components/SessionHistory.tsx")
ui = ui_path.read_text()

ui = replace_once(
    ui,
    'import { readSessionHistory } from "../lib/sessionHistoryRetry.ts";\n',
    'import { readSessionHistory } from "../lib/sessionHistoryRetry.ts";\nimport { sessionRowDisplay } from "../lib/sessionHistoryDisplay.ts";\n',
    "SessionHistory display import",
)

ui = replace_once(
    ui,
    r'''                  const title = row.title ?? row.firstMessage ?? row.id;
                  const detail = row.title !== null ? row.firstMessage : null;
''',
    r'''''',
    "SessionHistory row display 1",
)

ui = replace_once(
    ui,
    r'''                  const withheld = resumed !== undefined && shown === undefined;
''',
    r'''                  const { title, detail, isId } = sessionRowDisplay({ row, panes, workspaceId: workspace.workspace_id, agent, shown });
                  const withheld = resumed !== undefined && shown === undefined;
''',
    "SessionHistory row display 2",
)

ui = replace_once(
    ui,
    r'''row.title === null && row.firstMessage === null ? "session-id''',
    r'''isId ? "session-id''',
    "SessionHistory row display 3",
)

ui_path.write_text(ui)
PY
