import { expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openClaudeFile } from "./claude-sessions.ts";
import { claudeTranscriptFile } from "./claude-store.ts";

const ID = "00000000-0000-4000-8000-000000000001";

it.skipIf(process.platform === "win32")("reads a transcript through the user's own projects link, never a linked transcript", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ovis-claude-link-")));
  try {
    const disk = join(home, "disk", "projects");
    mkdirSync(join(disk, "-work"), { recursive: true });
    mkdirSync(join(home, ".claude"));
    symlinkSync(disk, join(home, ".claude", "projects"));
    writeFileSync(join(disk, "-work", `${ID}.jsonl`), "{}\n");
    const path = join(home, ".claude", "projects", "-work", `${ID}.jsonl`);
    expect(await claudeTranscriptFile(home, ID, ["/work"])).toBe(path);
    const file = await openClaudeFile(path);
    expect(file).not.toBeNull();
    await file?.close();
    const linked = join(disk, "-work", "linked.jsonl");
    symlinkSync(join(disk, "-work", `${ID}.jsonl`), linked);
    expect(await openClaudeFile(join(home, ".claude", "projects", "-work", "linked.jsonl"))).toBeNull();
    // only `projects` itself may be the link: a project folder under it may not
    symlinkSync(join(disk, "-work"), join(disk, "-linked"));
    expect(await openClaudeFile(join(home, ".claude", "projects", "-linked", `${ID}.jsonl`))).toBeNull();
  } finally { rmSync(home, { recursive: true, force: true }); }
});
