import { afterEach, beforeEach, expect, it, mock } from "bun:test";

import type { Page } from "../lib/page.fixture.ts";
import { openComposerPage } from "./Composer.fixture.ts";
import { Composer } from "./Composer.tsx";

let page: Page;
beforeEach(() => { page = openComposerPage(); });
afterEach(async () => { await page.close(); mock.restore(); });

for (const [used, window, text, detail] of [
  [116_000, 200_000, "58%", "Context 42% left · 116k of 200k tokens"],
  // an agent that names no window (Agy) still shows what is used
  [212_762, null, "21%", "Context 79% left · 213k of 1M tokens"],
  [1_200_000, 1_000_000, "100%", "Context 0% left · 1.2M of 1M tokens"],
] as const) {
  it(`shows ${text} used for ${used} tokens`, async () => {
    await page.render(<Composer paneId="p1" agent="claude" agentStatus="idle" connected autoFocus={false}
      metadata={{ model: "claude-opus-5-5", reasoning_effort: null, context: { used, window } }} onSend={() => true} onAbort={() => {}} onUploadImage={async () => ""} />);
    const number = page.one(".composer-context");
    expect([number.textContent, number.title, number.getAttribute("aria-label")]).toEqual([text, detail, detail]);
  });
}
