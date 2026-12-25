#!/bin/bash
# Session search: the sidebar's row, the panel over the app, and its host route. Everything else is in files/.
set -euo pipefail
python3 -I - <<'PY'
from pathlib import Path
def edit(path, *pairs):
    p = Path(path); s = p.read_text()
    for label, old, new in pairs:
        n = s.count(old)
        if n != 1: raise SystemExit(f"session-search: expected one {label} in {path}, found {n}")
        s = s.replace(old, new, 1)
    p.write_text(s)
edit("apps/host/routes/asked-routes.ts",
  ("history import", 'import { handleStoppedSessionsRequest } from "./stopped-sessions-routes.ts";\n', 'import { handleStoppedSessionsRequest } from "./stopped-sessions-routes.ts";\nimport { handleSessionSearchRequest } from "./session-search-routes.ts";\nimport { SESSION_SEARCH_PATH } from "../../../packages/protocol/session-search.ts";\n'),
  ("history route", '  if (pathname === SESSION_HISTORY_PATH) {\n', '  if (pathname.startsWith(`${SESSION_SEARCH_PATH}/`)) {\n    ctx.timeout(request, 30);\n    return handleSessionSearchRequest(request, url, { readOnly });\n  }\n\n  if (pathname === SESSION_HISTORY_PATH) {\n'))
edit("apps/web/src/components/MachineSidebar.tsx",
  ("split import", 'import { SidebarSplit } from "./SidebarSplit.tsx";\n', 'import { SidebarSplit } from "./SidebarSplit.tsx";\nimport { SessionSearchEntry } from "./SessionSearch.tsx";\n'),
  ("sidebar top", '    {lists !== null && <div className="sidebar-lists">\n', '    {props.machines.some((machine) => machine.id === "local") && <SessionSearchEntry watching={props.watching} />}\n    {lists !== null && <div className="sidebar-lists">\n'))
edit("apps/web/src/AppDialogs.tsx",
  ("surface import", 'import { LazySurface } from "./components/LazySurface.tsx";\n', 'import { LazySurface } from "./components/LazySurface.tsx";\nimport { SessionSearchHost } from "./components/SessionSearch.tsx";\n'),
  ("history dialog", '      {sessionHistory && sessionHistoryWorkspace && <MachineContext.Provider', '''      <SessionSearchHost machines={machines} watching={viewOnly("local")} paused={paletteOpen}
        onSelect={(paneId, view) => { selectTarget("local", paneId, view); void load(); }}
        onStarted={(paneId) => actions.agentStarted("local", paneId)} />
      {sessionHistory && sessionHistoryWorkspace && <MachineContext.Provider'''))
PY
# ccs comes with the plugin's install, after Ovis itself: its failure never fails the install
/usr/bin/env python3 -I - <<'PY'
from pathlib import Path
p = Path("herdr-plugin.toml"); s = p.read_text()
old = '''command = ["sh", "scripts/with-bun.sh", "apps/cli/plugin-launch.ts", "install"]
platforms = ["linux", "macos"]
'''
if s.count(old) != 1: raise SystemExit(f"session-search: expected one install step in herdr-plugin.toml, found {s.count(old)}")
p.write_text(s.replace(old, old + '''
# ccs, which the session search reads; only where there is none yet
[[build]]
command = ["sh", "scripts/install-ccs.sh"]
platforms = ["linux", "macos"]
'''))
PY
