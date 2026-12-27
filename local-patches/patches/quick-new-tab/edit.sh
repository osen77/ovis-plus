#!/bin/bash
# A "+" on each workspace row: a new tab with the agent last started here, without the dialog.
# It runs the New tab dialog unseen, so other patches' launch options (ccc, agy) apply too; the dialog is drawn only
# when the launch needs a person. Applied after ccc-launch (name order).
set -euo pipefail
python3 -I - <<'PY'
from pathlib import Path
R = Path("apps/web/src")

def edit(name, *pairs):
    p = R / name
    s = p.read_text()
    for old, new in pairs:
        if s.count(old) != 1:
            raise SystemExit(f"quick-new-tab: {name}: expected one {old[:70]!r}, found {s.count(old)}")
        s = s.replace(old, new, 1)
    p.write_text(s)

edit("tailwind.css", ('@import "tailwindcss/utilities.css" layer(utilities);\n', '@import "tailwindcss/utilities.css" layer(utilities);\n@import "./components/QuickTabButton.css";\n'))
edit("lib/actions.ts", ('  openNewTab: (target?: { machineId: string; workspaceId: string }) => void;\n', '  openNewTab: (target?: { machineId: string; workspaceId: string }, quick?: boolean) => void;\n'))
edit("lib/useAppActions.ts",
    ('import { selectionStill } from "./selectionMark.ts";\n', 'import { selectionStill } from "./selectionMark.ts";\nimport { quickTabBusy } from "./quickTab.ts";\n'),
    ('      openNewTab: (target) => {\n        const found = newTabTarget(target);\n        if (!found) return;\n        const { machineId, workspace, cwd } = found;\n        setDrawerOpen(false);\n',
     '''      openNewTab: (target, quick = false) => {
        if (quick && quickTabBusy()) return;
        const found = newTabTarget(target);
        if (!found) return;
        const { machineId, workspace, cwd } = found;
        const asked = selectionRef.current;
        // the drawer stays, with the button's progress in it, until the tab opens
        if (!quick) setDrawerOpen(false);
'''),
    ('cwd, number: workspace.tab_count + 1 });\n', 'cwd, number: workspace.tab_count + 1, ...(quick && { quick: { still: () => selectionStill(asked, selectionRef.current), onShown: () => setDrawerOpen(false) } }) });\n'))
edit("App.tsx", ('  useAddressBar({ newSessionOpen, ', '  useAddressBar({ newSessionOpen: newSessionOpen && !newTab?.quick, '))
edit("AppDialogs.tsx",
    ('resetKey={newSessionMachineId}><NewSessionDialog\n', 'resetKey={newSessionMachineId}><QuickTabWait quick={newTab?.quick !== undefined}><NewSessionDialog\n'),
    ('        onCreated={(paneId, agentStarted, messageWaits = false) => {\n          closeNewSession();\n',
     '''        onCreated={(paneId, agentStarted, messageWaits = false) => {
          // a quick launch leaves alone a dialog opened since, and the pane someone went to since
          const replaced = newTab?.quick !== undefined && newTabRef.current !== newTab;
          if (!replaced) closeNewSession();
'''),
    ('          if (messageWaits) pickView(newSessionMachineId, paneId, "chat", null);\n          selectTarget(newSessionMachineId, paneId);\n',
     '          if (messageWaits) pickView(newSessionMachineId, paneId, "chat", null);\n          if (!replaced && newTab?.quick?.still() !== false) selectTarget(newSessionMachineId, paneId);\n'),
    ('  const recentMachineIds = JSON.stringify(', '  const newTabRef = useRef(newTab);\n  newTabRef.current = newTab;\n  const recentMachineIds = JSON.stringify('),
    ('            || !machinesRef.current.find((m) => m.id === newSessionMachineId)?.snapshot?.panes.some((p) => p.pane_id === paneId));\n        }}\n      /></LazySurface>',
     '            || !machinesRef.current.find((m) => m.id === newSessionMachineId)?.snapshot?.panes.some((p) => p.pane_id === paneId));\n        }}\n      /></QuickTabWait></LazySurface>'))
p = R / "AppDialogs.tsx"
p.write_text('import { QuickTabWait } from "./components/QuickTabWait.tsx";\n' + p.read_text())

edit("components/Sidebar.tsx",
    ('import { RowMenu, type RowMenuItem } from "./RowMenu.tsx";\n', 'import { RowMenu, type RowMenuItem } from "./RowMenu.tsx";\nimport { QuickTabButton } from "./QuickTabButton.tsx";\n'),
    ('          <button type="button" className="sidebar-row-action row-menu-toggle" aria-label={t("More for {title}", { title: rowTitle })}',
     '''          {online && !watching && <QuickTabButton workspaceId={workspace.workspace_id} workspaceLabel={workspace.label} onPress={() => {
            if (agentTree) {
              if (repoFold) { if (collapsed || collapsedWorktrees.has(repoKey)) unfoldForNewAgent(workspace.workspace_id, repoKey); }
              else if (agentsAway || foldedAgents.has(workspace.workspace_id)) unfoldForNewAgent(workspace.workspace_id, undefined);
            }
            actions.openNewTab({ machineId, workspaceId: workspace.workspace_id }, true);
          }} />}
          <button type="button" className="sidebar-row-action row-menu-toggle" aria-label={t("More for {title}", { title: rowTitle })}'''))

D = "components/NewSessionDialog.tsx"
edit(D,
    ('import { optimisticRoster } from "../lib/optimisticRoster.ts";\n', 'import { optimisticRoster } from "../lib/optimisticRoster.ts";\nimport { holdQuickTab, quickAgent, quickTabKey, rememberQuickAgent, type QuickTab } from "../lib/quickTab.ts";\n'),
    ('  cwd: string | null;\n  number: number;\n}\n', '  cwd: string | null;\n  number: number;\n  quick?: QuickTab;\n}\n'),
    # what the dialog has half typed for this workspace is neither sent nor cleared by a quick launch
    ('${tab ? `tab:${tab.workspaceId}`', '${tab ? `${tab.quick ? "quick" : "tab"}:${tab.workspaceId}`'),
    ('prefill?.agent ?? rememberedAgent()', 'prefill?.agent ?? (tab?.quick ? quickAgent() : rememberedAgent())'),
    ('    const remembered = rememberedAgent();\n', '    const remembered = tab?.quick ? quickAgent() : rememberedAgent();\n'),
    ('        agentLaunch.keepAvailable(next, remembered);\n', '        agentLaunch.keepAvailable(next, remembered);\n        setAgentsRead(true);\n'),
    ('  const cwdEdited = useRef(false);\n', '''  const cwdEdited = useRef(false);
  const [agentsRead, setAgentsRead] = useState(false);
  const [quickShown, setQuickShown] = useState(false);
  const quiet = open && tab?.quick !== undefined && !quickShown;
  const quickStart = useRef<(() => void) | null>(null);
  const quickTried = useRef(false);
'''),
    ('  usePhoneSheetBack(() => { if (pending) return false; onClose(); }, open);\n', '  usePhoneSheetBack(() => { if (pending) return false; onClose(); }, open && !quiet);\n'),
    ('    if (!open) return;\n    writeNewSessionDraft(draftKey, { cwd,', '    if (!open || tab?.quick) return;\n    writeNewSessionDraft(draftKey, { cwd,'),
    ('  if (!open) {\n    return (\n', '''  const quickKey = quiet && tab ? quickTabKey(machineId, tab.workspaceId) : null;
  useEffect(() => (quickKey === null ? undefined : holdQuickTab(quickKey)), [quickKey]);
  // the quick launch: once the agents and presets are read, submit as Start would; anything a person must see or
  // choose draws the dialog instead
  useEffect(() => {
    if (!quiet) return;
    const show = (): void => { setQuickShown(true); tab?.quick?.onShown(); };
    if (error !== null || createdPaneId !== null) return show();
    if (quickTried.current || !agentsRead) return;
    if (agentKind === "") return show();
/*CCC*/    if (quickStart.current === null) { if (!agentLaunch.checkingEffort) show(); return; }
    quickTried.current = true;
    quickStart.current();
  });

  if (!open) {
    return (
'''),
    ('  const cancelDialog = (): void => {\n', '  quickStart.current = launch === null ? null : () => { void startWorkspace(cwd); };\n\n  const cancelDialog = (): void => {\n'),
    ('  const tabFolder = tab ? (tab.cwd ?? tab.workspaceLabel) : "";\n', '  const tabFolder = tab ? (tab.cwd ?? tab.workspaceLabel) : "";\n  if (quiet) return null;\n'))
p = R / D
s = p.read_text()
if s.count("rememberAgent(agentKind);\n") != 2:
    raise SystemExit("quick-new-tab: the launches no longer remember their agent")
s = s.replace("rememberAgent(agentKind);\n", "rememberAgent(agentKind);\n      rememberQuickAgent(agentKind);\n")
ccc = ""
if "fetchCccPresets" in s:
    # the preset last used is part of the launch: wait for the list, and ask when that preset is gone
    for old, new in (('  const [cccPreset, setCccPreset] = useState("");\n', '  const [cccPreset, setCccPreset] = useState("");\n  const [cccRead, setCccRead] = useState(false);\n'),
                     ('      setCccPresets(presets);\n', '      setCccPresets(presets);\n      setCccRead(true);\n'),
                     ('if (!cancelled) { setCccPresets([]); setCccPreset(""); }', 'if (!cancelled) { setCccPresets([]); setCccPreset(""); setCccRead(true); }')):
        if s.count(old) != 1:
            raise SystemExit("quick-new-tab: ccc-launch changed: " + old)
        s = s.replace(old, new, 1)
    ccc = '''    if (agentKind === "claude" && machineId === "local" && rememberedCccPreset() !== "") {
      if (!cccRead) return;
      if (cccPreset === "") return show();
    }
'''
s = s.replace("/*CCC*/", ccc, 1)
p.write_text(s)
PY
