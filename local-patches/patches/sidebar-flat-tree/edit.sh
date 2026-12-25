#!/bin/bash
# Imports files/…/SidebarFlatTree.css outside the cascade layers, and checks the upstream markup it styles.
set -euo pipefail
fail() { echo "  sidebar-flat-tree: $1"; exit 1; }
T=apps/web/src/tailwind.css
C=apps/web/src/components
perl -0pi -e 's/(\@import "tailwindcss\/utilities\.css" layer\(utilities\);\n)/$1\@import ".\/components\/SidebarFlatTree.css";\n/' "$T"
[ "$(grep -c 'SidebarFlatTree.css' "$T")" = 1 ] || fail "tailwind.css utilities import not found"
has() { local file=$1; shift; for name in "$@"; do grep -qE "(^|[^a-z-])$name([^a-z-]|\$)" "$C/$file" || fail "$name is gone from $file"; done; }
has Sidebar.tsx machine-workspaces is-two-line workspace-group has-selected-agent workspace-header workspace-toggle workspace-select workspace-name workspace-actions \
  workspace-agents workspace-agent workspace-agent-select workspace-agent-place workspace-agent-badges workspace-agent-actions sidebar-pane-meta sidebar-mark sidebar-pinned worktree-children row-menu-toggle
has MachineSidebar.tsx sidebar-shell is-agents-first is-agents-only pcs-sidebar sidebar-footer
has AgentSidebar.tsx agents-sidebar agent-item agent-row agent-row-state agent-actions data-state-said data-state-own
has SidebarSplit.tsx sidebar-split
grep -q 'agent-select::before' "$C/Sidebar.css" || fail "the tree lines are drawn elsewhere"
