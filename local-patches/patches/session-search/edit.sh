#!/bin/bash
# Session search: the sidebar's row, the panel over the app, its host route, and a renamed tab's session
# taking the tab's name. Everything else is in files/.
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
  ("history route", '  if (pathname === SESSION_HISTORY_PATH) {\n', '  if (pathname.startsWith(`${SESSION_SEARCH_PATH}/`)) {\n    ctx.timeout(request, 100);\n    return handleSessionSearchRequest(request, url, { readOnly, changed: () => ctx.services.core.broadcastAll({ type: "session-changed" }) });\n  }\n\n  if (pathname === SESSION_HISTORY_PATH) {\n'))
follows = 'import { nameFollows } from "../panes/session-manage.ts";\n'
edit("apps/host/routes/workspace-routes.ts",
  ("worded errors import", 'import { errorResponse, wordedHeaders } from "../herdr/worded-errors.ts";\n', 'import { errorResponse, wordedHeaders } from "../herdr/worded-errors.ts";\n' + follows),
  ("tab rename", '        await tabRename(payload.tab_id, label);\n', '        await tabRename(payload.tab_id, label);\n        void nameFollows({ tab: payload.tab_id }, label);\n'))
edit("apps/host/routes/pane-routes.ts",
  ("diagnostics import", 'import { ConversationDiagnostics } from', follows + 'import { ConversationDiagnostics } from'),
  ("pane rename", 'payload.label.length === 0 ? null : payload.label);\n', 'payload.label.length === 0 ? null : payload.label);\n      void nameFollows({ pane: payload.pane_id }, payload.label);\n'))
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
