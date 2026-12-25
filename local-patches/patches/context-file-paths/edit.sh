#!/bin/bash
# Hooks contextPaths.ts into upstream files by the code itself, not by diff context. Runs in the source root.
set -euo pipefail
fail() { echo "  context-file-paths: $1"; exit 1; }
# the file holding a piece of upstream code (it moves: App.tsx -> apps/web/src/lib/useFilePanels.ts in 0.4.14)
holder() { grep -lF -- "$1" apps/web/src/App.tsx apps/web/src/lib/*.ts apps/web/src/lib/*.tsx 2>/dev/null | head -1; }
# import line for $2 (a file under apps/web/src/lib) from file $1
import_into() { case "$1" in apps/web/src/lib/*) rel="./$2" ;; apps/web/src/components/*) rel="../lib/$2" ;; *) rel="./lib/$2" ;; esac; perl -0pi -e "s/^/import { $3 } from \"${rel//\//\\/}\";\n/" "$1"; }
# the selected pane's chat, and each pane of a split
# (the whole of viewFile: the path is resolved before it is sent to a split, a panel or a popup)
sel=$(holder 'const viewFile = useCallback((path: string) => {') || true
[ -n "$sel" ] || fail "selected pane's open site not found"
perl -0pi -e 's/const viewFile = useCallback\(\(path: string\) => \{\n(.*?)\n  \}, \[openFile, selectedPaneId, selectedMachineId,/const viewFile = useCallback((written: string) => void openInContext(written, selectedPaneId, selectedMachineId, (path) => {\n$1\n  }), [openFile, selectedPaneId, selectedMachineId,/s' "$sel"
grep -q 'void openInContext(written, selectedPaneId' "$sel" || fail "viewFile not rewritten"
import_into "$sel" contextPaths.ts openInContext
if [ -f apps/web/src/components/PaneOpenFile.tsx ] && grep -qF 'openRef.current({ path, paneId, machineId })' apps/web/src/components/PaneOpenFile.tsx; then
  perl -0pi -e 's/openRef\.current\(\{ path, paneId, machineId \}\)/void openInContext(path, paneId, machineId, (resolved) => openRef.current({ path: resolved, paneId, machineId }))/' apps/web/src/components/PaneOpenFile.tsx
  import_into apps/web/src/components/PaneOpenFile.tsx contextPaths.ts openInContext
else
  split=$(holder '(path) => openFile({ path, paneId: item.pane_id, machineId })') || true
  [ -n "$split" ] || fail "split pane's open site not found"
  perl -0pi -e 's/\(path\) => openFile\(\{ path, paneId: item\.pane_id, machineId \}\)/(path) => void openInContext(path, item.pane_id, machineId, (resolved) => openFile({ path: resolved, paneId: item.pane_id, machineId }))/' "$split"
  [ "$split" = "$sel" ] || import_into "$split" contextPaths.ts openInContext
fi
[ "$(cat apps/web/src/App.tsx apps/web/src/lib/*.ts apps/web/src/lib/*.tsx apps/web/src/components/PaneOpenFile.tsx 2>/dev/null | grep -c 'void openInContext(')" -ge 2 ] || fail "open sites not rewritten"
# every conversation answer is read for the paths it names
perl -0pi -e 's/export async function fetchPaneConversation\(/async function fetchPaneConversationRaw(/' apps/web/src/lib/api.ts
grep -q 'async function fetchPaneConversationRaw(' apps/web/src/lib/api.ts || fail "fetchPaneConversation not found"
cat >> apps/web/src/lib/api.ts <<'TS'

// [local patch: context-file-paths]
export async function fetchPaneConversation(...args: Parameters<typeof fetchPaneConversationRaw>): ReturnType<typeof fetchPaneConversationRaw> {
  const body = await fetchPaneConversationRaw(...args);
  rememberConversation(args[0], args[1] ?? "local", body);
  return body;
}
TS
perl -0pi -e 's/^/import { rememberConversation } from ".\/knownPaths.ts";\n/' apps/web/src/lib/api.ts
# prose: a bare name the conversation named with a folder is a link too
perl -0pi -e 's/export function splitFilePaths\(/function splitFilePathsRaw(/' apps/web/src/lib/filePaths.ts
grep -q 'function splitFilePathsRaw(' apps/web/src/lib/filePaths.ts || fail "splitFilePaths not found"
cat >> apps/web/src/lib/filePaths.ts <<'TS'

// [local patch: context-file-paths]
export function splitFilePaths(...args: Parameters<typeof splitFilePathsRaw>): ReturnType<typeof splitFilePathsRaw> {
  return splitFilePathsRaw(...args).flatMap((part) => typeof part === "string" ? splitKnownNames(part) : [part]);
}
TS
perl -0pi -e 's/^/import { splitKnownNames } from ".\/knownPaths.ts";\n/' apps/web/src/lib/filePaths.ts
