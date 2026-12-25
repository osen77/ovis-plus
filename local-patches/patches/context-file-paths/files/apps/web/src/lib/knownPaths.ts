/**
 * [local patch: context-file-paths] The absolute paths each pane's conversation named, and the file names they end in.
 * Imports nothing: api.ts and filePaths.ts feed and read it, and contextPaths.ts opens files by it.
 */
const MAX_PATHS = 400;
const MAX_NAMES = 300;

/** newest last, per pane on a PC */
const pathsByPane = new Map<string, string[]>();
const names = new Set<string>();
let namesPattern: RegExp | null = null;

const key = (paneId: string, machineId: string) => `${machineId}\u0000${paneId}`;
const PATH_TOKEN = /(?:^|[^A-Za-z0-9_.~/-])((?:~\/|\/)[^\s"'`<>()[\]{}|;,，。：；、！？（）【】「」《》]+)/gu;
export const LINE_SUFFIX = /(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)$/;
export const HAS_EXTENSION = /[^/]\.[A-Za-z0-9]{1,8}$/;

function strings(value: unknown, out: string[], depth = 0): void {
  if (depth > 12) return;
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, out, depth + 1);
  else if (value !== null && typeof value === "object") for (const item of Object.values(value)) strings(item, out, depth + 1);
}

function cleanPath(token: string): string | null {
  const path = token.replace(/[.:!?]+$/, "").replace(LINE_SUFFIX, "").replace(/\/+$/, "");
  // a root, an API route or a one-segment path says too little about a folder
  if (path.split("/").filter(Boolean).length < 2 || path.startsWith("//")) return null;
  return path;
}

/** Remembers the absolute paths a conversation answer holds, in their order. */
export function rememberConversation(paneId: string, machineId: string, body: unknown): void {
  const texts: string[] = [];
  strings(body, texts);
  const found: string[] = [];
  for (const text of texts) {
    for (const match of text.matchAll(PATH_TOKEN)) {
      const path = cleanPath(match[1]!);
      if (path !== null) found.push(path);
    }
  }
  if (found.length === 0) return;
  const k = key(paneId, machineId);
  const known = (pathsByPane.get(k) ?? []).filter((path) => !found.includes(path));
  known.push(...found.filter((path, index) => found.lastIndexOf(path) === index));
  pathsByPane.set(k, known.slice(-MAX_PATHS));
  let added = false;
  for (const path of found) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (HAS_EXTENSION.test(name) && name.length >= 3 && !names.has(name)) { names.add(name); added = true; }
  }
  if (added) {
    while (names.size > MAX_NAMES) names.delete(names.values().next().value!);
    namesPattern = null;
  }
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Text split around file names the conversation already named with a folder. */
export function splitKnownNames(text: string): (string | { path: string })[] {
  if (names.size === 0) return [text];
  namesPattern ??= new RegExp(`(^|[^A-Za-z0-9_./~@+-])(${[...names].sort((a, b) => b.length - a.length).map(escape).join("|")})(?![A-Za-z0-9_/-]|\\.[A-Za-z0-9])`, "g");
  const parts: (string | { path: string })[] = [];
  let offset = 0;
  for (const match of text.matchAll(namesPattern)) {
    const start = match.index + match[1]!.length;
    if (start > offset) parts.push(text.slice(offset, start));
    parts.push({ path: match[2]! });
    offset = match.index + match[0].length;
  }
  if (offset === 0) return [text];
  if (offset < text.length) parts.push(text.slice(offset));
  return parts;
}

/** The paths `paneId`'s conversation named, oldest first. */
export const pathsOf = (paneId: string, machineId: string): readonly string[] => pathsByPane.get(key(paneId, machineId)) ?? [];
