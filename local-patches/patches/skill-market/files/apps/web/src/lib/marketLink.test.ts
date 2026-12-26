/** [local patch: skill-market] What a link from ProtoHub leaves for the page, and that it is asked for once. */
import { afterEach, expect, it } from "bun:test";
import { onMarketWanted, takeMarketLink, takeWanted } from "./market.ts";

afterEach(() => { takeWanted(); });

it("keeps what a link named until the page asks, and tells whoever listens", () => {
  expect(takeMarketLink("?market=mcp%3Afigma")).toBe(true);
  let told = 0;
  const stop = onMarketWanted(() => { told += 1; });
  expect([told, takeWanted(), takeWanted()]).toEqual([1, { kind: "mcp", id: "figma" }, null]);
  takeMarketLink("?market=skill:cap_W-25"); stop(); takeMarketLink("?market=mcp:other");
  expect([told, takeWanted()]).toEqual([2, { kind: "mcp", id: "other" }]);
});
it("leaves any other link to the rest of the page", () => {
  for (const query of ["?pane=t3", "?market=", "?market=mcp:a%20b", "?market=other:x", "?market=mcp:../x"]) expect(takeMarketLink(query)).toBe(false);
  expect(takeWanted()).toBeNull();
});
