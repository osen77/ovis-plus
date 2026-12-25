import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";

export const AGY_TAIL_BYTES = 512 * 1024;
const HISTORY_TAIL_BYTES = 8 * 1024 * 1024;

type Json = Record<string, unknown>;
const asRecord = (value: unknown): Json => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
const nonEmpty = (value: unknown): string | null => typeof value === "string" && value.trim() !== "" ? value.trim() : null;

const CLAUDE_NOT_PROMPT = /^<(?:command-|local-command-|task-notification\b)|^Caveat: |^This session is being continued from a previous conversation\b/;
const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/gi;
const PASTED_TAG = /<\/?pasted_content(?:\s+[^>]*)?>/gi;
const SLASH_PROMPT = /^\/[A-Za-z0-9_:-]+(?:\s|$)/;
const PASTED_PLACEHOLDER = /\[Pasted text #(\d+)[^\]]*\]/g;
const HISTORY_SESSION_ID = /"sessionId"\s*:\s*"([^"]+)"/;

export function isSlashPrompt(text: string): boolean {
  return SLASH_PROMPT.test(text.trim());
}

export function cleanClaudePrompt(raw: string | null): string | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed === "" || CLAUDE_NOT_PROMPT.test(trimmed)) return null;
  const unwrapped = trimmed.replace(SYSTEM_REMINDER, "").replace(PASTED_TAG, "").trim();
  if (unwrapped === "" || CLAUDE_NOT_PROMPT.test(unwrapped)) return null;
  return unwrapped;
}

function readTailText(fd: number, size: number, max: number): { text: string; cutStart: boolean } {
  const start = Math.max(0, size - max);
  const length = Math.min(max, size - start);
  if (length <= 0) return { text: "", cutStart: false };
  const buffer = Buffer.alloc(length);
  let total = 0;
  while (total < length) {
    const got = readSync(fd, buffer, total, length - total, start + total);
    if (got <= 0) break;
    total += got;
  }
  return { text: buffer.subarray(0, total).toString("utf8"), cutStart: start > 0 };
}

function readFileTailLines(path: string, maxBytes: number): string[] {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size <= 0) return [];
    const { text, cutStart } = readTailText(fd, stat.size, maxBytes);
    if (text === "") return [];
    const lines = text.split("\n");
    return cutStart ? lines.slice(1) : lines;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { }
    }
  }
}

function expandHistoryDisplay(display: string, pastedContents: unknown): string {
  const map = asRecord(pastedContents);
  if (Object.keys(map).length === 0) return display;
  return display.replace(PASTED_PLACEHOLDER, (match, id: string) => {
    const entry = asRecord(map[id]);
    if (entry.type === "text" && typeof entry.content === "string" && entry.content.trim() !== "") {
      return entry.content.trim();
    }
    return match;
  });
}

export function claudeHistoryLastMessages(configDir: string, wantedIds: ReadonlySet<string>): Map<string, string> {
  const result = new Map<string, string>();
  if (wantedIds.size === 0) return result;
  const lines = readFileTailLines(join(configDir, "history.jsonl"), HISTORY_TAIL_BYTES);
  if (lines.length === 0) return result;
  const lastNonSlash = new Map<string, string>();
  const lastAny = new Map<string, string>();
  for (const line of lines) {
    const hit = HISTORY_SESSION_ID.exec(line);
    if (!hit) continue;
    const sid = hit[1]!;
    if (!wantedIds.has(sid)) continue;
    let parsed: Json;
    try { parsed = asRecord(JSON.parse(line)); } catch { continue; }
    if (parsed.sessionId !== sid || typeof parsed.display !== "string") continue;
    const expanded = expandHistoryDisplay(parsed.display, parsed.pastedContents);
    const cleaned = cleanClaudePrompt(expanded);
    if (cleaned === null) continue;
    lastAny.set(sid, cleaned);
    if (!isSlashPrompt(cleaned)) lastNonSlash.set(sid, cleaned);
  }
  for (const sid of wantedIds) {
    const chosen = lastNonSlash.get(sid) ?? lastAny.get(sid);
    if (chosen !== undefined) result.set(sid, chosen);
  }
  return result;
}

export function grokLastUserMessage(records: readonly Json[]): string | null {
  let last: string | null = null;
  let chunks: string[] = [];
  const flush = () => {
    if (chunks.length === 0) return;
    const text = nonEmpty(chunks.join(""));
    if (text !== null) last = text;
    chunks = [];
  };
  for (const value of records) {
    const update = asRecord(asRecord(value.params).update);
    if (update.sessionUpdate === "user_message_chunk") {
      const text = asRecord(update.content).text;
      if (typeof text === "string") chunks.push(text);
    } else {
      flush();
    }
  }
  flush();
  return last;
}
