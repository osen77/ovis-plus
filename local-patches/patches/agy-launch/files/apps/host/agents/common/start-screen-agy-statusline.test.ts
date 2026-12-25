import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forgetAgyState } from "../agy/agy.ts";
import { agyTranscriptPage } from "../../panes/transcript-pages.ts";
import { agyStartScreenUnused, startScreenMetadata } from "./start-screen.ts";

const AGY_CUSTOM = [
  "❯ agy",
  "",
  "       ▄▀▀▄         Antigravity CLI 1.4.4",
  "      ▀▀▀▀▀▀        user@example.test (Demo plan    )",
  "     ▀▀▀▀▀▀▀▀       Gemini 4 Hydrogen (Medium)",
  "    ▄▀▀     ▀▀▄      ~",
  "   ▄▀▀       ▀▀▄",
  "",
  " ────────────────────────────────────────",
  " >",
  " ────────────────────────────────────────",
  " Gemini 4 Hydrogen (Medium) | ctx 0% | wk 69% 6d | demo",
].join("\n");

describe("Antigravity custom statusLine parsing", () => {
  it("parses model and effort from custom `Model (Effort) | ctx xx% | ...` status lines", () => {
    expect(startScreenMetadata("agy-transcript", AGY_CUSTOM)).toEqual({
      model: "Gemini 4 Hydrogen",
      reasoning_effort: "medium",
    });
    expect(startScreenMetadata(
      "agy-transcript",
      AGY_CUSTOM.replace("Gemini 4 Hydrogen (Medium) | ctx 0% | wk 69% 6d | demo", "Gemini 4 Neon (XHigh) | ctx 18% | main* | app"),
    )).toEqual({
      model: "Gemini 4 Neon",
      reasoning_effort: "xhigh",
    });
    expect(startScreenMetadata(
      "agy-transcript",
      AGY_CUSTOM.replace("Gemini 4 Hydrogen (Medium) | ctx 0% | wk 69% 6d | demo", "Orchestrator (Neon) | ctx 0% | wk 100% | demo"),
    )).toEqual({
      model: "Orchestrator (Neon)",
      reasoning_effort: null,
    });
    expect(startScreenMetadata(
      "agy-transcript",
      AGY_CUSTOM.replace("Gemini 4 Hydrogen (Medium) | ctx 0% | wk 69% 6d | demo", "Claude Opus 5.5 (High) | ctx 42% | ✋1 | feat/ui* | ovis"),
    )).toEqual({
      model: "Claude Opus 5.5",
      reasoning_effort: "high",
    });
  });

  it("recognizes an unused start screen with custom statusLine while still rejecting active conversations or panels", () => {
    expect(agyStartScreenUnused(AGY_CUSTOM)).toBeTrue();
    const withPrompt = AGY_CUSTOM.replace(" ────────────────────────────────────────\n >", " > hello\n\n ✦ Hi!\n\n ────────────────────────────────────────\n >");
    expect(agyStartScreenUnused(withPrompt)).toBeFalse();
    expect(agyStartScreenUnused(`${AGY_CUSTOM}\n Switch Model`)).toBeFalse();
    expect(startScreenMetadata("agy-transcript", AGY_CUSTOM.replace("Gemini 4 Hydrogen (Medium) | ctx 0% | wk 69% 6d | demo", "col1 | col2 | col3"))).toEqual({
      model: null,
      reasoning_effort: null,
    });
  });

  it("extracts context token usage (input_tokens + cache_read_tokens) from agy PLANNER_RESPONSE steps", async () => {
    const root = mkdtempSync(join(tmpdir(), "agy-ctx-"));
    const session = "11111111-2222-3333-4444-555555555555";
    const logsDir = join(root, "brain", session, ".system_generated", "logs");
    const convDir = join(root, "conversations");
    mkdirSync(logsDir, { recursive: true });
    mkdirSync(convDir, { recursive: true });
    const transcript = join(logsDir, "transcript_full.jsonl");
    const db = new Database(join(convDir, `${session}.db`));
    db.exec("CREATE TABLE steps (idx INTEGER PRIMARY KEY, status INTEGER NOT NULL DEFAULT 3)");
    try {
      const lines = [
        JSON.stringify({ step_index: 0, type: "USER_INPUT", status: "DONE", content: "hi" }),
        JSON.stringify({ step_index: 1, type: "PLANNER_RESPONSE", status: "DONE", model: "gemini-4-neon-high", content: "hello", input_tokens: 12000, cache_read_tokens: 158000, output_tokens: 400 }),
        JSON.stringify({ step_index: 2, type: "PLANNER_RESPONSE", status: "DONE", model: "gemini-4-neon-high", content: "more", input_tokens: 21187, cache_read_tokens: 191575, output_tokens: 500 }),
      ];
      writeFileSync(transcript, `${lines.join("\n")}\n`);
      db.exec("INSERT INTO steps(idx) VALUES (0), (1), (2)");
      const page = await agyTranscriptPage(transcript);
      expect(page.metadata.context).toEqual({ used: 212762, window: null });
      expect(page.metadata.model).toBe("gemini-4-neon");
      expect(page.metadata.reasoning_effort).toBe("high");

      // Rewinding removes step 2 from catalog -> context falls back to step 1
      db.exec("DELETE FROM steps WHERE idx = 2");
      forgetAgyState(transcript);
      const rewound = await agyTranscriptPage(transcript);
      expect(rewound.metadata.context).toEqual({ used: 170000, window: null });
    } finally {
      forgetAgyState(transcript);
      db.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
