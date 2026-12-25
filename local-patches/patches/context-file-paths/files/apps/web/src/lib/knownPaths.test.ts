import { expect, test } from "bun:test";
import { splitFilePaths } from "./filePaths.ts";
import { pathsOf, rememberConversation, splitKnownNames } from "./knownPaths.ts";

test("a conversation's absolute paths are kept, newest last, and its file names become links", () => {
  rememberConversation("w1:p1", "local", { turns: [{ text: "saved /work/app/a.log, then `~/notes/plan.md:12`" }, { text: "see src/lib/x.ts and https://example.com/api/v1 and /work/app/a.log" }] });
  expect(pathsOf("w1:p1", "local")).toEqual(["~/notes/plan.md", "/work/app/a.log"]);
  expect(pathsOf("w1:p2", "local")).toEqual([]);
  expect(splitKnownNames("a.log plan.md, my-a.log a.log.bak")).toEqual([{ path: "a.log" }, " ", { path: "plan.md" }, ", my-a.log a.log.bak"]);
  expect(splitFilePaths("open a.log now")).toEqual(["open ", { path: "a.log" }, " now"]);
});
