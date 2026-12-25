#!/bin/bash
# ~/.claude/projects 是用户自己的软链（指向外盘）时照常读会话。v0.5.19 起有两道检查：按路径核对
# （ownedClaudeFile）和按打开的目录逐级核对（heldInStore），两道都要放行。
# 条件：只放行 projects 这一个目录，链接本身与它指向的目录都归当前用户；其他目录和会话文件仍不许是链接。
# 打开文件时，链接只在开头认一次：检查之后才被换成链接的 projects 照旧拒绝（上游的防调包测试）。
set -euo pipefail
/usr/bin/python3 -I - <<'PY'
from pathlib import Path

p = Path('apps/host/agents/claude/claude-sessions.ts')
s = p.read_text()
pairs = [
('''export async function ownedClaudeFile(path: string): Promise<boolean> {
''', '''/**
 * [local patch: claude-symlink-projects] Where the store's `projects` above `path` leads, when it is the user's own link
 * to a directory of their own (kept on another disk); null for a plain folder, or a link that is not.
 */
async function linkedProjects(path: string): Promise<string | null> {
  for (let dir = dirname(path); dirname(dir) !== dir; dir = dirname(dir)) {
    if (basename(dirname(dir)) !== ".claude") continue;
    if (basename(dir) !== "projects") return null;
    const link = await lstat(dir);
    if (!link.isSymbolicLink() || !ownUid(link.uid)) return null;
    const real = await realpath(dir);
    return await ownedClaudeDirectory(real) ? real : null;
  }
  return null;
}

export async function ownedClaudeFile(path: string, linked?: string | null): Promise<boolean> {
  const projects = linked === undefined ? await linkedProjects(path) : linked;
'''),
('''    for (const dir of parents.reverse()) if (!await (dir === parent ? ownedClaudeStore : ownedClaudeDirectory)(dir)) return false;
''', '''    for (const dir of parents.reverse()) {
      if (projects !== null && dir === join(parent, "projects")) { if (await realpath(dir) !== projects) return false; continue; }
      if (!await (dir === parent ? ownedClaudeStore : ownedClaudeDirectory)(dir)) return false;
    }
'''),
('async function heldInStore(path: string, identity: string): Promise<boolean> {\n',
 'async function heldInStore(path: string, identity: string, projects: string | null): Promise<boolean> {\n'),
('''    for (const folder of folders) {
      held.push(at = at.open(folder, "directory"));
''', '''    for (const [depth, folder] of folders.entries()) {
      held.push(at = depth === 0 && projects !== null ? openHeldDirectory(projects, true) : at.open(folder, "directory"));
'''),
('''  for (let tries = 0; tries < OPEN_TRIES; tries++) {
    if (!await ownedClaudeFile(path)) return null;
''', '''  const projects = await linkedProjects(path);
  for (let tries = 0; tries < OPEN_TRIES; tries++) {
    if (!await ownedClaudeFile(path, projects)) return null;
'''),
('kept = await heldInStore(path, `${info.dev}:${info.ino}`);', 'kept = await heldInStore(path, `${info.dev}:${info.ino}`, projects);'),
]
for old, new in pairs:
    if s.count(old) != 1:
        raise SystemExit(f'claude-symlink-projects: anchor missing or duplicated: {old[:60]!r}')
    s = s.replace(old, new, 1)
p.write_text(s)
PY
