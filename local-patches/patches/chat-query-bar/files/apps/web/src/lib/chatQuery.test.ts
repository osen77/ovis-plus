import { describe, expect, it } from "bun:test";
import type { ConversationPart, ConversationTurn } from "../../../../packages/protocol/protocol.ts";
import { chatQuery, queryAbove, queryRows, queryText } from "./chatQuery.ts";

const turn = (role: ConversationTurn["role"], ...parts: ConversationPart[]): { turn: ConversationTurn } => ({ turn: { role, ts: null, parts } });
const user = (text: string) => turn("user", { kind: "text", text });
const answer = turn("assistant", { kind: "text", text: "done" });
const picture: ConversationPart = { kind: "image", media_type: "image/png", ref: "r" };

describe("the question over an answer", () => {
  it("counts what the person asked, not notices, results or command rows", () => {
    const rows = [user("first question"), answer, turn("user", { kind: "notice", text: "n" }), { turn: null }, turn("user", picture), user("  ")];
    expect(queryRows(rows)).toEqual([0, 4]);
    expect(queryText(rows[4]!.turn!)).toBe("[图片]");
  });

  it("is the last one above the view, and none while it or the newest one is in sight", () => {
    const queries = [0, 2, 6];
    expect(queryAbove(queries, 1, 1)).toBe(0);
    expect(queryAbove(queries, 3, 5)).toBe(2);
    expect(queryAbove(queries, 2, 4)).toBeNull();
    expect(queryAbove(queries, 5, 7)).toBeNull();
    expect(queryAbove(queries, 7, 9)).toBe(6);
    expect(queryAbove([4], 1, 2)).toBeNull();
    expect(queryAbove([], 1, 2)).toBeNull();
  });

  it("puts the request before a short reply with it", () => {
    const rows = [user("why does the build fail on CI"), answer, user("👌"), answer, user("👌 修吧"), answer, user("now release the new version")];
    const queries = queryRows(rows);
    expect(chatQuery(rows, queries, 4)).toEqual({ row: 4, text: "👌 修吧", before: { row: 0, text: "why does the build fail on CI" } });
    expect(chatQuery(rows, queries, 6)?.before).toBeNull();
    expect(chatQuery([user("ok")], [0], 0)?.before).toBeNull();
  });
});
