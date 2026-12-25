/**
 * [local patch: context-file-paths] A file the agent names without its folder ("saved to
 * apply.log", `src/lib/a.ts` in another repository) opens where the conversation put it: the
 * absolute paths earlier in the pane's conversation (tool calls, messages) say which folder.
 *
 * Order when a relative name is opened: a known file whose path ends in it (newest first), then
 * the server's own lookup (the pane's folder and below), then the known folders and a few of
 * their parents joined with it. Nothing found: the name opens as written, as before.
 * Bare names in prose become links once the conversation named that file with a folder.
 */
import { peekPaneConversation } from "./api.ts";
import { host } from "./host.ts";
import { HAS_EXTENSION, LINE_SUFFIX, pathsOf, rememberConversation } from "./knownPaths.ts";

const MAX_TRIES = 40;
const PARENTS = 3;

function knownPaths(paneId: string, machineId: string): readonly string[] {
  const peeked = peekPaneConversation(paneId, machineId);
  if (peeked !== undefined) rememberConversation(paneId, machineId, peeked);
  return pathsOf(paneId, machineId);
}

async function exists(path: string, paneId: string, machineId: string): Promise<boolean> {
  try { return "path" in await host.files.fetchFileInfo(path, paneId, machineId); } catch { return false; }
}

async function firstExisting(paths: readonly string[], paneId: string, machineId: string): Promise<string | null> {
  const tries = paths.slice(0, MAX_TRIES);
  const found = await Promise.all(tries.map((path) => exists(path, paneId, machineId)));
  const index = found.indexOf(true);
  return index < 0 ? null : tries[index]!;
}

function folderOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return HAS_EXTENSION.test(name) ? path.slice(0, path.lastIndexOf("/")) : path;
}

/** Another patch's say over where a resolved path opens; true when it opened it. */
type OpenInterceptor = (path: string, paneId: string, machineId: string) => Promise<boolean>;
let interceptor: OpenInterceptor | null = null;
export function setOpenInterceptor(next: OpenInterceptor | null): void {
  interceptor = next;
}

/** Where `path` is, as the conversation put it: the path to show (with its line), or `path` as written. */
/** Folders a path may be written relative to while starting with `/` (a file server's own paths). */
const rootedIn: string[] = [];
export function registerPathRoot(root: string): void {
  if (!rootedIn.includes(root)) rootedIn.push(root);
}

export async function resolveInContext(path: string, paneId: string, machineId: string): Promise<string> {
  const target = path.trim();
  if (target.startsWith("/") && rootedIn.length > 0) {
    // `/docs/…` as a file server shows it: missing on disk, present under that server's root
    const bare = target.replace(LINE_SUFFIX, "");
    if (rootedIn.some((root) => bare === root || bare.startsWith(`${root}/`)) || await exists(bare, paneId, machineId)) return path;
    for (const root of rootedIn) if (await exists(root + bare, paneId, machineId)) return root + target;
    return path;
  }
  if (target === "" || target.startsWith("/") || target.startsWith("~") || /^[A-Za-z]:[\\/]/.test(target)) return path;
  const relative = target.replace(LINE_SUFFIX, "").replace(/^\.\//, "");
  const line = target.slice(target.replace(LINE_SUFFIX, "").length);
  const known = [...knownPaths(paneId, machineId)].reverse();
  try {
    const files = known.filter((candidate) => candidate.endsWith(`/${relative}`));
    const file = await firstExisting(files, paneId, machineId);
    if (file !== null) return file + line;
    const folders: string[] = [];
    for (const candidate of known) {
      let folder = folderOf(candidate);
      for (let up = 0; up <= PARENTS && folder.split("/").filter(Boolean).length >= 2; up++) {
        if (!folders.includes(folder)) folders.push(folder);
        folder = folder.slice(0, folder.lastIndexOf("/"));
      }
    }
    try {
      const info = await host.files.fetchFileInfo(path, paneId, machineId);
      // several files under the pane's folder end in it: a folder the conversation named that holds
      // exactly one of them picks it, the deepest such folder first, then the newest; a guess
      // between several stays the viewer's question
      if ("candidates" in info) {
        const home = info.candidates.find((candidate) => candidate.startsWith("/Users/") || candidate.startsWith("/home/"))?.split("/").slice(0, 3).join("/");
        const expand = (folder: string) => home !== undefined && folder.startsWith("~/") ? home + folder.slice(1) : folder;
        let best: { path: string; depth: number } | null = null;
        for (const folder of new Set(known.map(folderOf).map(expand))) {
          const inside = info.candidates.filter((candidate) => candidate.startsWith(`${folder}/`));
          const depth = folder.split("/").length;
          if (inside.length === 1 && (best === null || depth > best.depth)) best = { path: inside[0]!, depth };
        }
        return best !== null ? best.path + line : path;
      }
      return info.path + line;
    } catch { /* not under the pane's folder */ }
    const joined = await firstExisting(folders.map((folder) => `${folder}/${relative}`), paneId, machineId);
    return joined !== null ? joined + line : path;
  } catch {
    return path;
  }
}

/** Opens `path` where the conversation put it; `viewer` gets the path to show. */
export async function openInContext(path: string, paneId: string | null, machineId: string, viewer: (path: string) => void): Promise<void> {
  const resolved = paneId === null ? path : await resolveInContext(path, paneId, machineId);
  if (paneId !== null && interceptor !== null && await interceptor(resolved, paneId, machineId).catch(() => false)) return;
  viewer(resolved);
}
