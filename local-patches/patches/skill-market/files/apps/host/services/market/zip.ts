/**
 * [local patch: skill-market] Reads a skill's ZIP whole, in memory: its plain files under the skill's own folder, or an
 * error. Nothing is written here, and a name that could leave the folder, a link, a locked or a damaged entry refuses the
 * whole archive. ProtoHub checks the same before it sends one; this PC does not take its word.
 */
import { inflateRawSync } from "node:zlib";

const MAX_FILES = 500;
export const MAX_BYTES = 20 * 1024 * 1024;

export interface SkillFile { path: string; data: Buffer; executable: boolean }
export interface SkillArchive { name: string; files: SkillFile[] }

const bad = (why: string): Error => new Error(`the skill's archive ${why}`);
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function entries(zip: Buffer): SkillFile[] {
  // the end record is last but for a comment of up to 64 KiB
  let end = zip.length - 22;
  for (const stop = Math.max(0, end - 0xffff); end >= stop && zip.readUInt32LE(end) !== 0x06054b50; end--);
  if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50) throw bad("is not a ZIP");
  const count = zip.readUInt16LE(end + 10);
  if (count === 0 || count > MAX_FILES) throw bad("has too many files, or none");
  const files: SkillFile[] = [], seen = new Set<string>();
  let at = zip.readUInt32LE(end + 16), total = 0;
  for (let index = 0; index < count; index++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw bad("is damaged");
    const flags = zip.readUInt16LE(at + 8), method = zip.readUInt16LE(at + 10), crc = zip.readUInt32LE(at + 16);
    const packed = zip.readUInt32LE(at + 20), size = zip.readUInt32LE(at + 24), nameLength = zip.readUInt16LE(at + 28);
    const mode = zip.readUInt16LE(at + 40), local = zip.readUInt32LE(at + 42);
    const path = zip.toString("utf8", at + 46, at + 46 + nameLength);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const parts = path.replace(/\/$/, "").split("/");
    if (/[\\\0:]/.test(path) || parts.some((part) => part === "" || part === "." || part === "..")) throw bad("names a file outside its folder");
    const type = mode & 0o170000;
    if (type !== 0 && type !== 0o100000 && type !== 0o040000) throw bad("holds a link");
    if (path.endsWith("/")) continue;
    if (flags & 1 || (method !== 0 && method !== 8)) throw bad("is locked or packed in an unknown way");
    // a Mac's and a Windows PC's disks take names that differ only in case for one file
    const key = path.normalize("NFC").toLowerCase();
    if (seen.has(key)) throw bad("names a file twice");
    seen.add(key);
    total += size;
    if (total > MAX_BYTES) throw bad("is too large");
    if (zip.readUInt32LE(local) !== 0x04034b50) throw bad("is damaged");
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(start, start + packed);
    const data = method === 0 ? Buffer.from(body) : size === 0 ? Buffer.alloc(0) : inflateRawSync(body, { maxOutputLength: size });
    if (data.length !== size || Bun.hash.crc32(data) !== crc) throw bad("is damaged");
    if (parts[0] === "__MACOSX" || parts.at(-1) === ".DS_Store") continue;
    files.push({ path, data, executable: (mode & 0o111) !== 0 });
  }
  return files;
}

/** The skill in `zip`, named as its SKILL.md names it, else as its one top folder. */
export function readSkillArchive(zip: Buffer): SkillArchive {
  if (zip.length > MAX_BYTES) throw bad("is too large");
  let files: SkillFile[];
  try { files = entries(zip); }
  catch (error) { throw error instanceof RangeError ? bad("is damaged") : error; }
  const top = files.some(({ path }) => path === "SKILL.md") ? "" : files.find(({ path }) => /^[^/]+\/SKILL\.md$/.test(path))?.path.split("/")[0];
  if (top === undefined || (top !== "" && files.some(({ path }) => !path.startsWith(`${top}/`)))) throw bad("has no SKILL.md at its top");
  const inside = top === "" ? files : files.map((file) => ({ ...file, path: file.path.slice(top.length + 1) }));
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(inside.find(({ path }) => path === "SKILL.md")!.data.toString("utf8").replace(/^\uFEFF/, ""))?.[1] ?? "";
  const named = /^name:[ \t]*["']?([^"'\r\n#]+?)["']?[ \t]*$/m.exec(front)?.[1] ?? "";
  const name = [named, top].find((candidate) => NAME.test(candidate));
  if (name === undefined) throw bad("does not name its skill");
  return { name, files: inside };
}
