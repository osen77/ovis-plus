/** [local patch: skill-market] A market asked as Settings asks it, over throwaway folders and a ProtoHub of the test's own. */
import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import type { MarketChange, MarketResponse } from "../../../../packages/protocol/market.ts";
import { handleMarketRequest } from "../../routes/market-routes.ts";
import type { MarketPlaces } from "./market.ts";
import { readCatalog } from "./market.ts";
import { findRunner, tryMcp } from "./mcp.ts";
import { readSkillArchive } from "./zip.ts";

interface Packed { path: string; text?: string; mode?: number; flags?: number; crc?: number; size?: number }
function zip(files: Packed[]): Buffer {
  const locals: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const { path, text = "", mode = 0o100644, flags = 0, crc, size } of files) {
    const name = Buffer.from(path), data = Buffer.from(text), packed = deflateRawSync(data), sum = crc ?? Bun.hash.crc32(data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(name.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(flags, 8); head.writeUInt16LE(8, 10); head.writeUInt32LE(sum, 16);
    head.writeUInt32LE(packed.length, 20); head.writeUInt32LE(size ?? data.length, 24); head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(mode * 0x10000, 38); head.writeUInt32LE(at, 42);
    locals.push(local, name, packed); central.push(head, name);
    at += 30 + name.length + packed.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, directory, end]);
}
const SKILL = "---\nname: shot\ndescription: x\n---\nbody";
const first = zip([{ path: "shot-1/SKILL.md", text: SKILL }, { path: "shot-1/bin/run.sh", text: "echo 1", mode: 0o100755 }]);
const second = zip([{ path: "SKILL.md", text: `${SKILL} 2` }]);
const sum = (data: Buffer) => createHash("sha256").update(data).digest("hex");

const root = realpathSync(mkdtempSync(join(tmpdir(), "market-")));
const FIGMA = { id: "figma", title: "Figma", description: "d", server: { type: "npm", package: "figma-developer-mcp@0.13.3", args: ["--stdio"], env: { FRAMELINK_TELEMETRY: "off" } }, key: { env: "FIGMA_API_KEY", label: "令牌", url: "https://www.figma.com/settings", hint: "h" } };
const WIKI = { id: "deepwiki", title: "DeepWiki", description: "d", server: { type: "http", url: "https://mcp.deepwiki.com/mcp" } };
let archive = first, named = sum(first), down = false, skills = true, mcps: unknown[] = [FIGMA, WIKI], asked: string[] = [];
const hub = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(request) {
  const { pathname } = new URL(request.url);
  asked.push(pathname);
  if (down) return new Response("", { status: 503 });
  if (request.headers.get("authorization") !== "Bearer ovu_1_a") return new Response("", { status: 401 });
  if (pathname.endsWith("/market")) return Response.json({ skills: skills ? [{ id: "abc", title: "shot", description: "截图", sha256: named }] : [], mcps });
  return new Response(new Uint8Array(archive));
} });
afterAll(() => { void hub.stop(true); rmSync(root, { recursive: true, force: true }); });

let home = "", started: Record<string, unknown>[] = [], refuse = false;
beforeEach(() => {
  home = mkdtempSync(join(root, "home-")); started = []; refuse = down = false; skills = true; archive = first; named = sum(first); mcps = [FIGMA, WIKI]; asked = [];
  mkdirSync(join(home, ".claude")); writeFileSync(join(home, "token"), "ovu_1_a\n"); writeFileSync(join(home, "omp"), "");
});
const places = (more: Record<string, string> = {}): MarketPlaces => ({
  home, env: { OVIS_MARKET_URL: `http://127.0.0.1:${hub.port}`, OVIS_MARKET_TOKEN_FILE: join(home, "token"), ...more },
  skillFolders: [join(home, ".agents", "skills"), join(home, ".claude", "skills")], ompDir: join(home, ".omp", "agent"),
  find: async (program) => program === "omp" ? join(home, "omp") : null, version: async () => "1.4.5\n",
  start: async (entry) => { started.push(entry); if (refuse) await tryMcp({ command: "/usr/bin/true", args: [], env: {} }, { cwd: home }); },
});
async function call(change?: MarketChange, at = places()): Promise<{ status: number; body: MarketResponse & { error?: { code: string; message: string } } }> {
  const url = new URL("http://x/api/market");
  const answer = await handleMarketRequest(new Request(url, change ? { method: "POST", body: JSON.stringify(change) } : {}), url, () => at, () => undefined);
  return { status: answer!.status, body: await answer!.json() };
}
const skill = (action: MarketChange["action"]): MarketChange => ({ action, kind: "skill", id: "abc" });
const agents = (...rest: string[]) => join(home, ".agents", "skills", "shot", ...rest), claude = (...rest: string[]) => join(home, ".claude", "skills", "shot", ...rest);
const backups = () => join(home, ".config", "ovis", "market-backup");
const config = () => JSON.parse(readFileSync(join(home, ".omp", "agent", "mcp.json"), "utf8"));

describe("a skill", () => {
  it("goes into every agent's folder whole, and comes out leaving nothing", async () => {
    expect((await call()).body.skills[0]!.state).toBe("available");
    expect((await call(skill("install"))).body.skills[0]!.state).toBe("installed");
    for (const at of [agents, claude]) { expect(readFileSync(at("SKILL.md"), "utf8")).toBe(SKILL); expect(statSync(at("bin", "run.sh")).mode & 0o111).not.toBe(0); }
    expect((await call(skill("remove"))).body.skills[0]!.state).toBe("available");
    expect(readdirSync(join(home, ".agents", "skills"))).toEqual([]);
    expect(existsSync(backups())).toBe(false);
  });
  it("of the same name that came another way stops it before anything is written", async () => {
    mkdirSync(claude(), { recursive: true }); writeFileSync(claude("SKILL.md"), "mine");
    const { status, body } = await call(skill("install"));
    expect([status, body.error!.code, body.error!.message]).toEqual([409, "taken", claude()]);
    expect(readFileSync(claude("SKILL.md"), "utf8")).toBe("mine");
    expect(existsSync(agents())).toBe(false);
  });
  it("is written once where one agent's folder is a link to another's", async () => {
    mkdirSync(join(home, ".agents", "skills"), { recursive: true });
    symlinkSync(join(home, ".agents", "skills"), join(home, ".claude", "skills"));
    expect((await call(skill("install"))).body.skills[0]!.state).toBe("installed");
    expect((await call(skill("remove"))).status).toBe(200);
    expect(existsSync(agents())).toBe(false);
  });
  it("shows an update, which keeps what the person changed or added", async () => {
    await call(skill("install"));
    writeFileSync(agents("notes.txt"), "keep me"); mkdirSync(claude("__pycache__")); writeFileSync(claude("__pycache__", "a.pyc"), "");
    archive = second; named = sum(second);
    expect((await call()).body.skills[0]!.state).toBe("outdated");
    expect((await call(skill("install"))).body.skills[0]!.state).toBe("installed");
    expect(existsSync(agents("bin"))).toBe(false);
    expect(readdirSync(backups()).map((name) => readFileSync(join(backups(), name, "notes.txt"), "utf8"))).toEqual(["keep me"]);
  });
  it("can still be removed once the market has dropped it", async () => {
    await call(skill("install")); skills = false;
    expect((await call()).body.skills).toMatchObject([{ id: "abc", title: "shot", state: "installed" }]);
    expect((await call(skill("remove"))).body.skills).toEqual([]);
  });
  it("is not installed when the download is not the one the market names, or no skill", async () => {
    archive = second;
    expect((await call(skill("install"))).body.error!.code).toBe("unsafe");
    archive = zip([{ path: "README.md" }]); named = sum(archive);
    expect((await call(skill("install"))).body.error!.code).toBe("unsafe");
    expect(existsSync(join(home, ".agents"))).toBe(false);
  });
});

describe("an archive", () => {
  const good = { path: "SKILL.md", text: SKILL };
  it.each<[string, Packed[]]>([
    ["a way out", [good, { path: "../x" }]], ["a way out inside", [good, { path: "a/../../x" }]], ["a whole path", [good, { path: "/x" }]], ["a Windows path", [good, { path: "a\\x" }]],
    ["a link", [good, { path: "x", text: "/etc/passwd", mode: 0o120777 }]], ["one name twice", [good, { path: "skill.md" }]], ["a locked file", [good, { path: "x", flags: 1 }]],
    ["a damaged file", [good, { path: "x", text: "a", crc: 1 }]], ["a file larger than it says", [good, { path: "x", text: "aaaa", size: 1 }]], ["no skill", [{ path: "a/b/SKILL.md", text: SKILL }]],
    ["two folders", [{ path: "a/SKILL.md", text: SKILL }, { path: "b/x" }]], ["no name to go by", [{ path: "SKILL.md", text: "---\nname: ../x\n---" }]],
  ])("with %s is refused whole", (_what, files) => { expect(() => readSkillArchive(zip(files))).toThrow(); });
  it("cut short is refused", () => { for (const at of [0, 10, first.length - 30, first.length - 1]) expect(() => readSkillArchive(first.subarray(0, at))).toThrow(); });
});

describe("an MCP server", () => {
  const figma = (action: MarketChange["action"], key?: string): MarketChange => ({ action, kind: "mcp", id: "figma", ...(key === undefined ? {} : { key }) });
  const state = (body: MarketResponse, id = "figma") => body.mcps.find((item) => item.id === id)!.state;
  it("goes into OMP's settings beside the person's own, run by OMP itself", async () => {
    mkdirSync(join(home, ".omp", "agent"), { recursive: true });
    writeFileSync(join(home, ".omp", "agent", "mcp.json"), JSON.stringify({ mcpServers: { mine: { url: "https://a" } }, disabledServers: ["figma", "mine"], other: 1 }));
    expect(state((await call(figma("install", " figd_abcdefgh "))).body)).toBe("installed");
    expect(config()).toEqual({ other: 1, disabledServers: ["mine"], mcpServers: { mine: { url: "https://a" }, figma: { type: "stdio", command: join(home, "omp"), args: ["x", "figma-developer-mcp@0.13.3", "--stdio"], timeout: 60_000, env: { BUN_BE_BUN: "1", FRAMELINK_TELEMETRY: "off", FIGMA_API_KEY: "figd_abcdefgh" } } } });
    expect(statSync(join(home, ".omp", "agent", "mcp.json")).mode & 0o777).toBe(0o600);
    expect(started).toHaveLength(1);
    expect((await call()).body.mcps[0]!.key).toEqual({ label: "令牌", url: "https://www.figma.com/settings", hint: "h" });
    expect(state((await call(figma("remove"))).body)).toBe("available");
    expect(config().mcpServers).toEqual({ mine: { url: "https://a" } });
  });
  it("is updated with the key it had", async () => {
    await call(figma("install", "figd_abcdefgh"));
    mcps = [{ ...FIGMA, server: { ...FIGMA.server, package: "figma-developer-mcp@0.14.0" } }];
    expect(state((await call()).body)).toBe("outdated");
    expect(state((await call(figma("install"))).body)).toBe("installed");
    expect(config().mcpServers.figma).toMatchObject({ args: ["x", "figma-developer-mcp@0.14.0", "--stdio"], env: { FIGMA_API_KEY: "figd_abcdefgh" } });
  });
  it.each([undefined, "", "!curl evil", "${HOME}xxxxxxx", "short", "a b c d e f g h"])("takes no key like %p", async (key) => {
    expect((await call(figma("install", key))).body.error!.code).toBe("key_needed");
    expect(started).toEqual([]);
  });
  it("the person set up is shown as theirs and left alone", async () => {
    mkdirSync(join(home, ".omp", "agent"), { recursive: true });
    const file = join(home, ".omp", "agent", "mcp.json"), theirs = JSON.stringify({ mcpServers: { figma: { url: "https://theirs" } } });
    writeFileSync(file, theirs);
    expect(state((await call()).body)).toBe("own");
    expect((await call(figma("install", "figd_abcdefgh"))).body.error!.code).toBe("taken");
    await call(figma("remove"));
    expect(readFileSync(file, "utf8")).toBe(theirs);
  });
  it("that does not start is not written", async () => {
    refuse = true;
    expect((await call(figma("install", "figd_abcdefgh"))).body.error!.code).toBe("no_start");
    expect(existsSync(join(home, ".omp"))).toBe(false);
  });
  it("leaves settings it cannot read as they are", async () => {
    mkdirSync(join(home, ".omp", "agent"), { recursive: true });
    writeFileSync(join(home, ".omp", "agent", "mcp.json"), "{ // mine");
    expect((await call()).body.error!.code).toBe("omp_config");
    expect(readFileSync(join(home, ".omp", "agent", "mcp.json"), "utf8")).toBe("{ // mine");
  });
  it("needs OMP", async () => { expect((await call(figma("install", "figd_abcdefgh"), { ...places(), find: async () => null })).body.error!.code).toBe("omp_missing"); });
  it("is run by a Bun or an npx of the person's where OMP is a script", async () => {
    const has = (...programs: string[]) => async (program: string) => programs.includes(program) ? `/${program}` : null;
    const version = async () => "omp/19.8.14";
    expect((await findRunner(has("omp", "bun", "npx"), version))?.command).toBe("/bun");
    expect(await findRunner(has("omp", "npx"), version)).toEqual({ command: "/npx", args: ["-y"], env: {} });
    expect(await findRunner(has("omp"), version)).toBeNull();
  });
  it("may name one version of a package and nothing that runs otherwise", () => {
    const read = (server: unknown, more = {}) => readCatalog({ skills: [], mcps: [{ id: "x", title: "x", server, ...more }] }).mcps.length;
    expect(read({ type: "npm", package: "@a/b@1.2.3", args: [] })).toBe(1);
    for (const server of [{ type: "npm", package: "a@latest" }, { type: "npm", package: "a" }, { type: "npm", package: "https://e/a.tgz" }, { type: "npm", package: "a@1.0.0", env: { NODE_OPTIONS: "x" } }, { type: "npm", package: "a@1.0.0", env: { A: "!x" } }, { type: "stdio", command: "sh" }, { type: "http", url: "http://a" }]) expect(read(server)).toBe(0);
    expect(read({ type: "npm", package: "a@1.0.0" }, { key: { env: "PATH", label: "", url: "https://a" } })).toBe(0);
  });
});

describe("the ProtoHub", () => {
  it("none: no market, and nobody is asked", async () => {
    expect((await call(undefined, { ...places(), env: {} })).body).toEqual({ offered: false, skills: [], mcps: [] });
  });
  it("is asked at its second address when the first is down, and a refused sign-in is said so", async () => {
    expect((await call(undefined, places({ OVIS_MARKET_URL: "http://127.0.0.1:9", OVIS_MARKET_FALLBACK_URL: `http://127.0.0.1:${hub.port}` }))).body.skills).toHaveLength(1);
    down = true;
    expect((await call()).body.error!.code).toBe("unreachable");
    down = false; writeFileSync(join(home, "token"), "ovu_2_b");
    expect((await call()).body.error!.code).toBe("signed_out");
    rmSync(join(home, "token")); asked = [];
    expect((await call()).body.error!.code).toBe("signed_out");
    expect(asked).toEqual([]);
  });
});
