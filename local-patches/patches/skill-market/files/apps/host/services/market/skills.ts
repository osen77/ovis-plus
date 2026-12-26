/**
 * [local patch: skill-market] The market's skills on this PC: a copy in each folder coding agents read a person's skills
 * from (agent-skills.ts), with a record beside its SKILL.md of what was written. Only a folder with that record is the
 * market's: a skill of the same name that came another way stops the install before anything is written. A copy the
 * person changed or added to is kept under ~/.config/ovis/market-backup before an update or a removal takes its place.
 * A skill OMP installed from GitHub has a record too, which says only whose it is: what was written is not known, so all
 * of it is kept.
 */
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { readJsonSync } from "../../platform/fs-json.ts";
import type { SkillArchive } from "./zip.ts";

export const RECORD = ".ovis-market.json";
/** one an agent installed has no `sha256`, and the `rev` it was told */
export interface SkillRecord { id: string; title: string; description: string; sha256: string; rev?: string; files: Record<string, string> }
export interface SkillCopy { folder: string; record: SkillRecord }

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

function readRecord(folder: string): SkillRecord | null {
  const record = readJsonSync<Partial<SkillRecord> & { agent?: unknown }>(join(folder, RECORD));
  if (typeof record?.id === "string" && record.agent === true) return { id: record.id, title: basename(folder), description: "", sha256: "", ...(typeof record.rev === "string" ? { rev: record.rev } : {}), files: {} };
  return typeof record?.id === "string" && typeof record.sha256 === "string" && typeof record.files === "object" && record.files !== null
    ? { id: record.id, title: String(record.title ?? basename(folder)), description: String(record.description ?? ""), sha256: record.sha256, files: record.files } : null;
}

/** Each folder once: one may be a link to another. */
function distinct(roots: readonly string[]): string[] {
  const seen = new Set<string>();
  return roots.filter((root) => {
    let real = root;
    try { real = realpathSync(root); } catch { /* not made yet */ }
    return !seen.has(real) && seen.add(real);
  });
}

export function installedSkills(roots: readonly string[]): SkillCopy[] {
  return distinct(roots).flatMap((root) => {
    let names: string[];
    try { names = readdirSync(root); } catch { return []; }
    return names.flatMap((name) => {
      const folder = join(root, name);
      if (name.startsWith(".") || !lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return [];
      const record = readRecord(folder);
      return record === null ? [] : [{ folder, record }];
    });
  });
}

function filesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .filter((path) => path !== RECORD && !/(^|\/)(\.DS_Store$|__pycache__\/)/.test(path));
}

/** Whether something in the copy is the person's: a file changed since, or one that was not there. */
export function changedByPerson({ folder, record }: SkillCopy): boolean {
  return filesIn(folder).some((path) => record.files[path] === undefined || record.files[path] !== sha256(readFileSync(join(folder, path))));
}

function takeAway(copy: SkillCopy, backups: string): void {
  if (!changedByPerson(copy)) { rmSync(copy.folder, { recursive: true, force: true }); return; }
  const kept = join(backups, `${basename(copy.folder)}-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 4)}`);
  mkdirSync(dirname(kept), { recursive: true });
  try { renameSync(copy.folder, kept); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    cpSync(copy.folder, kept, { recursive: true });
    rmSync(copy.folder, { recursive: true, force: true });
  }
}

/** Where a skill of this name is already that the market did not put there. */
export class SkillTaken extends Error {}

export function installSkill(roots: readonly string[], backups: string, { name, files }: SkillArchive, about: Omit<SkillRecord, "files">): void {
  const places = distinct(roots), had = installedSkills(roots).filter(({ record }) => record.id === about.id);
  for (const root of places) {
    const folder = join(root, name);
    if (lstatSync(folder, { throwIfNoEntry: false }) !== undefined && !had.some((copy) => copy.folder === folder)) throw new SkillTaken(folder);
  }
  const record: SkillRecord = { ...about, files: Object.fromEntries(files.map(({ path, data }) => [path, sha256(data)])) };
  // every copy is whole on its disk before the first takes its place
  const staged = places.map((root) => {
    mkdirSync(root, { recursive: true });
    return { folder: join(root, name), from: join(root, `.ovis-market-${randomUUID()}`) };
  });
  try {
    for (const { from } of staged) {
      for (const { path, data, executable } of files) {
        const to = join(from, path);
        mkdirSync(dirname(to), { recursive: true });
        writeFileSync(to, data);
        if (executable) chmodSync(to, 0o755);
      }
      writeFileSync(join(from, RECORD), `${JSON.stringify(record)}\n`);
    }
    for (const copy of had) takeAway(copy, backups);
    for (const { from, folder } of staged) renameSync(from, folder);
  } finally {
    for (const { from } of staged) if (existsSync(from)) rmSync(from, { recursive: true, force: true });
  }
}

export function removeSkill(roots: readonly string[], backups: string, id: string): void {
  for (const copy of installedSkills(roots)) if (copy.record.id === id) takeAway(copy, backups);
}
