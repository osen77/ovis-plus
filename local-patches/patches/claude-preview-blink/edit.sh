#!/bin/bash
# Claude 跑命令时聊天正文上下跳：工具汇总行（Running 1 shell command…）前的圆点会闪，灭的那一拍行首是两个空格，
# 上游把它当成上一段正文的续行，正文于是一出一没。两拍都认作工具活动，不当回复。上游合入后删掉本目录。
set -euo pipefail
/usr/bin/python3 -I - <<'PY'
from pathlib import Path

p = Path('apps/host/agents/claude/claude-preview-screen.ts')
s = p.read_text()
pairs = [
('''const cjk = ''', '''/** [local patch: claude-preview-blink] A group of tool calls on a row of its own, with no ⎿ below it. */
const groupStep = String.raw`(?:ran|read|searched for|edited|listed|created) (?:\\d+|an?) (?:shell commands?|files?|patterns?|director(?:y|ies))`;
const toolGroup = new RegExp(String.raw`^(?:[A-Z][a-z]+ing (?:for )?(?:\\d+|an?) .*…(?: · (?:\\d+[hms] ?)+)?|(?=[A-Z])(?i:${groupStep})(?:, ${groupStep})*)$`, "u");
const cjk = '''),
('''  let start = end;
''', '''  if (toolGroup.test((rows[end] ?? "").slice(2)) && (/^[●⏺] /u.test(rows[end]!) || !rows[end - 1])) return null;
  let start = end;
'''),
]
for old, new in pairs:
    if s.count(old) != 1:
        raise SystemExit(f'claude-preview-blink: anchor not found once: {old!r}')
    s = s.replace(old, new)
p.write_text(s)
PY
