/** [local patch: skill-market] ovis://market?item=…, which ProtoHub's pages open. */
import { expect, it } from "bun:test";
import { openLinkQuery } from "./openLink.ts";

it("passes on the item's name alone", () => {
  expect(openLinkQuery("ovis://market?item=mcp:figma&pane=t3&settings=access")).toBe("?market=mcp%3Afigma");
  expect(openLinkQuery("ovis://market/?item=skill%3Acap_W-25")).toBe("?market=skill%3Acap_W-25");
});
it("refuses anything that is no item", () => {
  for (const link of ["ovis://market", "ovis://market?item=", "ovis://market?item=mcp:a/b", "ovis://market?item=cmd:x", "ovis://market/x?item=mcp:a", "ovis://u@market?item=mcp:a", "https://market?item=mcp:a", `ovis://market?item=mcp:${"a".repeat(65)}`]) expect(openLinkQuery(link)).toBeNull();
});
