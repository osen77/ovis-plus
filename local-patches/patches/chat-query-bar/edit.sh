#!/bin/bash
# The question an answer belongs to, in one line over the chat once it has scrolled out of view.
set -euo pipefail
python3 -I - <<'PY'
from pathlib import Path
def edit(path, *pairs):
    p = Path("apps/web/src") / path; s = p.read_text()
    for old, new in pairs:
        if s.count(old) != 1: raise SystemExit(f"chat-query-bar: {path}: expected one {old[:70]!r}, found {s.count(old)}")
        s = s.replace(old, new, 1)
    p.write_text(s)
edit("components/ChatView.tsx",
  ('import { ChatMinimap } from "./ChatMinimap.tsx";\n', 'import { ChatMinimap } from "./ChatMinimap.tsx";\nimport { ChatQueryBar } from "./ChatQueryBar.tsx";\nimport "./ChatQueryBar.css";\n'),
  ('  const minimapWheel = useCallback(', '''  // below the page's header, where the reader sees it
  const jumpToQuery = useCallback((index: number) => {
    const node = scroller.current;
    jumpToTurn(index, (node === null ? 0 : parseFloat(getComputedStyle(node).scrollPaddingTop) || 0) + 8);
  }, [jumpToTurn]);
  const minimapWheel = useCallback('''),
  ('  const jumpToTurn = useCallback((index: number) => {\n', '  const jumpToTurn = useCallback((index: number, viewOffset = 0) => {\n'),
  ('scrollToIndex({ index, animated: false, viewPosition: 0 });\n  }, [navigationRef]);', 'scrollToIndex({ index, animated: false, viewPosition: 0, viewOffset });\n  }, [navigationRef]);'),
  ('    {state.source === "conversation" && <ChatMinimap ', '    {state.source === "conversation" && ChatTimeline !== null && <ChatQueryBar key={timelineScope} rows={listRows} positions={rowPositions} scroller={scroller} onJump={jumpToQuery} />}\n    {state.source === "conversation" && <ChatMinimap '))
PY
