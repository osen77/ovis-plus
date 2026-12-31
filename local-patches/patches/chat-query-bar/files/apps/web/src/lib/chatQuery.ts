import type { ConversationTurn } from "../../../../packages/protocol/protocol.ts";
import { minimapTurnRows, type MinimapRow } from "./chatMinimap.ts";

/** A reply this short ("👌 修吧", "继续") does not say what the chat is about: the request before it is shown with it. */
const SHORT_REPLY_CHARS = 8;

export interface ChatQuery {
  readonly row: number;
  readonly text: string;
  /** the last request with something to say before a short reply */
  readonly before: { readonly row: number; readonly text: string } | null;
}

export function queryText(turn: ConversationTurn): string {
  const words = turn.parts.map((part) => part.kind === "text" ? part.text.trim() : part.kind === "shell" ? `!${part.command}` : "").filter((text) => text !== "").join("\n\n");
  return words !== "" ? words : turn.parts.some((part) => part.kind === "image") ? "[图片]" : "";
}

/** The rows holding what the person asked, in order. */
export function queryRows(rows: readonly MinimapRow[]): number[] {
  return minimapTurnRows(rows).filter((row) => queryText(rows[row]!.turn!) !== "");
}

/**
 * The question the view's content answers: the last one above its top row. None while that question is itself at the
 * top, and none while the newest one is in sight, where an older one over it would be taken for it.
 */
export function queryAbove(queries: readonly number[], firstVisible: number, lastVisible: number): number | null {
  const newest = queries.at(-1);
  if (newest === undefined || (newest >= firstVisible && newest <= lastVisible)) return null;
  const above = queries.findLast((row) => row <= firstVisible);
  return above === undefined || above === firstVisible ? null : above;
}

export function chatQuery(rows: readonly MinimapRow[], queries: readonly number[], row: number): ChatQuery | null {
  const turn = rows[row]?.turn;
  if (!turn) return null;
  const text = queryText(turn);
  const short = (words: string): boolean => words.length <= SHORT_REPLY_CHARS;
  const before = !short(text) ? undefined : queries.findLast((at) => at < row && !short(queryText(rows[at]!.turn!)));
  return { row, text, before: before === undefined ? null : { row: before, text: queryText(rows[before]!.turn!) } };
}
