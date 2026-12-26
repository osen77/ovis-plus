#!/bin/bash
# OMP 的聊天界面里点模型名就能换模型和思考强度，不用去终端敲 /model。
# 走 Ovis 启动 OMP 时本来就带上的扩展：它在 OMP 进程里开一个只有本人能连的本机 socket，用 OMP 自己的接口切换，只影响当前会话。
set -euo pipefail
/usr/bin/python3 -I - <<'PY'
from pathlib import Path

def edit(path, *changes):
    p = Path(path); s = p.read_text()
    for old, new in changes:
        if s.count(old) != 1:
            raise SystemExit(f"omp-model-switch: {path}: expected 1 of {old[:70]!r}, found {s.count(old)}")
        s = s.replace(old, new)
    p.write_text(s)

TAG = "// [local patch: omp-model-switch] "

edit("apps/host/approvals/omp.ts",
    ('import { contextUsage, extensionApprovals } from "./extension.ts";\n',
     'import { contextUsage, extensionApprovals } from "./extension.ts";\nimport { OMP_MODEL_GLUE } from "./omp-model-glue.ts";\n'),
    ('const GLUE = `\n', 'const GLUE = `${OMP_MODEL_GLUE}\n'),
    ('  on("session_start", (event, ctx) => {\n    reportContext(event, ctx);\n',
     '  ' + TAG + 'the chat\'s model button (agents/omp/omp-model.ts)\n'
     '  const mainTerminal = (ctx) => ctx?.mode === "tui" && ctx.agent?.kind === "main";\n'
     '  on("session_switch", (_event, ctx) => { if (mainTerminal(ctx)) serveModel(pi, ctx); });\n'
     '  on("session_shutdown", (_event, ctx) => { if (mainTerminal(ctx)) stopModel(); });\n'
     '  on("session_start", (event, ctx) => {\n    reportContext(event, ctx);\n    if (mainTerminal(ctx)) serveModel(pi, ctx);\n'))
edit("apps/host/agents/agent-driver.ts",
    ('import { parseGjcSuggestion, parseOmpSuggestion } from "./omp/omp-input.ts";\n',
     'import { parseGjcSuggestion, parseOmpSuggestion } from "./omp/omp-input.ts";\nimport { ompModel } from "./omp/omp-model.ts";\n'),
    ('    terminalModelReason: () => "omp lists its models only by refreshing its sign-in: pick one in its terminal with /model",\n',
     '    ' + TAG + 'by the extension Ovis starts omp with\n    model: ompModel,\n'
     '    terminalModelReason: () => "This omp runs without Ovis\'s extension: pick a model in its terminal with /model, or start omp again from Ovis",\n'))
PY
