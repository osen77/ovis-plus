/** [local patch: skill-market] A market asked as Settings asks it, over throwaway folders and a ProtoHub of the test's own. */
import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import type { MarketAgentId, MarketChange, MarketResponse } from "../../../../packages/protocol/market.ts";
import { handleMarketRequest } from "../../routes/market-routes.ts";
import type { MarketPlaces } from "./market.ts";
import { readCatalog } from "./market.ts";
import { codexHome } from "./mcp-agents.ts";
import { findRunner, tryMcp } from "./mcp.ts";
import { cancelSignIn } from "./market.ts";
import { McpWantsSignIn, NotSignedIn, type OAuthLogin } from "./sign-in.ts";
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
const SERP = { id: "serpapi", title: "SerpApi", description: "d", server: { type: "http_key", url: "https://mcp.serpapi.com/mcp", header: "Authorization", prefix: "Bearer " }, key: { label: "密钥", url: "https://serpapi.com/manage-api-key" } };
const SIGNED = { id: "figma", title: "Figma", description: "d", server: { type: "http", url: "https://mcp.figma.com/mcp" } };
const REPO = "https://github.com/someone/logo-design";
let repo: string | null = null, version: { commit?: string; rev?: string } = {}, archive = first, named = sum(first), down = false, skills = true, mcps: unknown[] = [FIGMA, WIKI, SERP], asked: string[] = [];
const hub = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(request) {
  const { pathname } = new URL(request.url);
  asked.push(pathname);
  if (down) return new Response("", { status: 503 });
  if (request.headers.get("authorization") !== "Bearer ovu_1_a") return new Response("", { status: 401 });
  if (pathname.endsWith("/market")) return Response.json({ skills: skills ? [{ id: "abc", title: "shot", description: "截图", ...(repo === null ? { sha256: named } : { repo, ...version }) }] : [], mcps });
  return new Response(new Uint8Array(archive));
} });
afterAll(() => { void hub.stop(true); rmSync(root, { recursive: true, force: true }); });

let home = "", started: Record<string, unknown>[] = [], refuse = false, ran: { args: readonly string[]; stdin?: string | undefined }[] = [], claudeRefuses = false, wants = false, allows = true, ompKnows = true, logins: string[][] = [], given: string[] = [], asking = Promise.withResolvers<void>();
beforeEach(() => {
  asking = Promise.withResolvers();
  wants = false; allows = ompKnows = true; logins = []; given = [];
  home = mkdtempSync(join(root, "home-")); started = []; ran = []; refuse = down = claudeRefuses = false; skills = true; repo = null; version = {}; archive = first; named = sum(first); mcps = [FIGMA, WIKI, SERP]; asked = [];
  mkdirSync(join(home, ".claude")); writeFileSync(join(home, "token"), "ovu_1_a\n"); writeFileSync(join(home, "omp"), "");
});
/** `claude mcp`, as 2.1 answers: no name twice, and nothing removed that is not there. */
const run: MarketPlaces["run"] = async (program, args, { stdin } = {}) => {
  if (program.endsWith("omp") && args[0]?.startsWith("auth")) {
    if (args[1] === "--help") return { stdout: ompKnows ? "    omp auth import credentials.json" : "USAGE omp launch", exitCode: 0 };
    given.push(args.join(" ") + (stdin === undefined ? "" : ` ${stdin}`));
    return { stdout: "", exitCode: 0 };
  }
  if (args[1] === "logout") { logins.push([...args]); return { stdout: "", exitCode: 0 }; }
  if (!program.endsWith("claude")) return { stdout: "1.4.5\n", exitCode: 0 };
  ran.push({ args, stdin });
  const file = join(home, ".claude.json"), config = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}, servers = config.mcpServers ?? {};
  const id = args[4]!, adds = args[1] === "add-json";
  if (claudeRefuses || (servers[id] !== undefined) === adds) return { stdout: "", exitCode: 1 };
  if (adds) servers[id] = JSON.parse(stdin!); else delete servers[id];
  writeFileSync(file, JSON.stringify({ ...config, mcpServers: servers }));
  return { stdout: "", exitCode: 0 };
};
/** a PC that has all three */
const all = (more: Partial<MarketPlaces> = {}): MarketPlaces => { mkdirSync(join(home, ".codex"), { recursive: true }); return { ...places(), find: async (program) => ["omp", "claude", "codex"].includes(program) ? join(home, "omp").replace(/omp$/, program) : null, ...more }; };
const places = (more: Record<string, string> = {}): MarketPlaces => ({
  home, env: { OVIS_MARKET_URL: `http://127.0.0.1:${hub.port}`, OVIS_MARKET_TOKEN_FILE: join(home, "token"), ...more },
  skillFolders: [join(home, ".agents", "skills"), join(home, ".claude", "skills")], ompDir: join(home, ".omp", "agent"),
  find: async (program) => program === "omp" ? join(home, "omp") : null, run,
  open: async () => undefined,
  login: async (_program, args) => { logins.push([...args]); return allows; },
  signIn: async (url, _challenge, { signal }) => {
    asking.resolve();
    if (!allows) await new Promise((_, reject) => { signal.addEventListener("abort", () => { reject(new NotSignedIn("off")); }); });
    return { type: "oauth", access: "a1", refresh: "r1", expires: 1, tokenUrl: "https://t", authorizationUrl: "https://a", clientId: "c", resource: url } satisfies OAuthLogin;
  },
  start: async (entry) => { started.push(entry); if (wants) throw new McpWantsSignIn(""); if (refuse) await tryMcp({ command: "/usr/bin/true", args: [], env: {} }, { cwd: home }); },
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
  it("that is only on GitHub is left to OMP, known by the record it leaves, and kept whole when it goes", async () => {
    repo = REPO;
    const { body } = await call();
    expect(body.skills).toEqual([{ id: "abc", title: "shot", description: "截图", state: "available", repo: REPO }]);
    expect(body.folders).toEqual([join(home, ".agents", "skills"), join(home, ".claude", "skills")]);
    expect((await call(skill("install"))).body.error!.code).toBe("gone");
    mkdirSync(agents(), { recursive: true }); writeFileSync(agents("SKILL.md"), SKILL); writeFileSync(agents(".ovis-market.json"), '{"id":"abc","agent":true}');
    expect((await call()).body.skills[0]!.state).toBe("installed");
    // an archive came since: it takes the place of what the agent wrote
    repo = null;
    expect((await call()).body.skills[0]!.state).toBe("outdated");
    expect((await call(skill("install"))).body.skills[0]!.state).toBe("installed");
    expect(readdirSync(backups()).map((name) => readFileSync(join(backups(), name, "SKILL.md"), "utf8"))).toEqual([SKILL]);
    expect(existsSync(claude("bin", "run.sh"))).toBe(true);
  });
  it("that is only on GitHub has an update once the skills there are others, until the agent has written the new record", async () => {
    repo = REPO; version = { commit: "a".repeat(40), rev: "1".repeat(64) };
    const wrote = (more: object) => { mkdirSync(agents(), { recursive: true }); writeFileSync(agents("SKILL.md"), SKILL); writeFileSync(agents(".ovis-market.json"), JSON.stringify({ id: "abc", agent: true, ...more })); };
    wrote({ rev: "1".repeat(64) });
    expect((await call()).body.skills[0]).toMatchObject({ state: "installed", ...version });
    // a commit that left the skills alone
    version = { ...version, commit: "b".repeat(40) };
    expect((await call()).body.skills[0]!.state).toBe("installed");
    version = { ...version, rev: "2".repeat(64) };
    const { body } = await call();
    expect([body.skills[0]!.state, body.backups]).toEqual(["outdated", backups()]);
    wrote({ rev: "2".repeat(64) });
    expect((await call()).body.skills[0]!.state).toBe("installed");
    // from before there was a rev
    wrote({});
    expect((await call()).body.skills[0]!.state).toBe("outdated");
    // GitHub did not answer the market: nothing is said of an update
    version = {};
    expect((await call()).body.skills[0]!.state).toBe("installed");
    version = { commit: "main; rm", rev: "2".repeat(64) };
    expect((await call()).body.skills[0]!.commit).toBeUndefined();
  });
  it("is read from a repository's own page alone", () => {
    const read = (at: string) => readCatalog({ skills: [{ id: "a", repo: at }], mcps: [] }).skills.length;
    expect([REPO, "https://github.com/a/b.c_d-e"].map(read)).toEqual([1, 1]);
    for (const at of [`${REPO}/tree/main`, `${REPO}?a`, `${REPO}\nrun this`, `${REPO} `, "https://github.com/a/..", "http://github.com/a/b", "https://github.com.evil/a/b", "https://evil/a/b", ""]) expect(read(at)).toBe(0);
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
  const change = (action: MarketChange["action"], id: string, agent?: MarketAgentId, key?: string): MarketChange => ({ action, kind: "mcp", id, ...(agent === undefined ? {} : { agent }), ...(key === undefined ? {} : { key }) });
  const figma = (action: MarketChange["action"], key?: string, agent?: MarketAgentId): MarketChange => change(action, "figma", agent, key);
  const offer = (body: MarketResponse, id = "figma", agent: MarketAgentId = "omp") => body.agents.find((each) => each.id === agent)!.mcps.find((item) => item.id === id);
  const state = (body: MarketResponse, id = "figma", agent: MarketAgentId = "omp") => offer(body, id, agent)?.state;
  const states = (body: MarketResponse, id = "figma") => body.agents.map((agent) => state(body, id, agent.id));
  it("goes into OMP's settings beside the person's own, run by OMP itself", async () => {
    mkdirSync(join(home, ".omp", "agent"), { recursive: true });
    writeFileSync(join(home, ".omp", "agent", "mcp.json"), JSON.stringify({ mcpServers: { mine: { url: "https://a" } }, disabledServers: ["figma", "mine"], other: 1 }));
    expect(state((await call(figma("install", " figd_abcdefgh "))).body)).toBe("installed");
    expect(config()).toEqual({ other: 1, disabledServers: ["mine"], mcpServers: { mine: { url: "https://a" }, figma: { type: "stdio", command: join(home, "omp"), args: ["x", "figma-developer-mcp@0.13.3", "--stdio"], timeout: 60_000, env: { BUN_BE_BUN: "1", FRAMELINK_TELEMETRY: "off", FIGMA_API_KEY: "figd_abcdefgh" } } } });
    expect(statSync(join(home, ".omp", "agent", "mcp.json")).mode & 0o777).toBe(0o600);
    expect(started).toHaveLength(1);
    expect(offer((await call()).body)!.key).toBeUndefined();
    const removed = (await call(figma("remove"))).body;
    expect(removed.agents.map(({ id }) => id)).toEqual(["omp"]);
    expect(offer(removed)).toMatchObject({ state: "available", key: { label: "令牌", url: "https://www.figma.com/settings", hint: "h" } });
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
    const file = join(home, ".omp", "agent", "mcp.json"), { body } = await call();
    expect([body.agents, body.skills.length]).toEqual([[{ id: "omp", name: "OMP", mcps: [], unreadable: file }], 1]);
    expect((await call(figma("install", "figd_abcdefgh"))).body.error).toMatchObject({ code: "agent_config", message: file });
    expect(readFileSync(join(home, ".omp", "agent", "mcp.json"), "utf8")).toBe("{ // mine");
  });
  const toml = () => readFileSync(join(home, ".codex", "config.toml"), "utf8");
  const claudeConfig = () => JSON.parse(readFileSync(join(home, ".claude.json"), "utf8"));
  const recorded = () => JSON.parse(readFileSync(join(home, ".config", "ovis", "market.json"), "utf8"));
  it("goes into the one agent picked and no other, and out of it leaving its settings as they were", async () => {
    const at = all(), mine = '# mine\nmodel = "gpt"\n\n[mcp_servers.other]\ncommand = "x"\n\n# about this one\n[projects."/a b"]\ntrust_level = "trusted"\n';
    const before = { kept: 1, mcpServers: { other: { type: "http", url: "https://a" } } };
    writeFileSync(join(home, ".codex", "config.toml"), mine); writeFileSync(join(home, ".claude.json"), JSON.stringify(before));
    const args = ["x", "figma-developer-mcp@0.13.3", "--stdio"], env = { BUN_BE_BUN: "1", FRAMELINK_TELEMETRY: "off", FIGMA_API_KEY: "figd_abcdefgh" };
    let { body } = await call(figma("install", "figd_abcdefgh", "codex"), at);
    expect(body.agents.map(({ name }) => name)).toEqual(["OMP", "Claude Code", "Codex"]);
    expect(states(body)).toEqual(["available", "available", "installed"]);
    expect(Bun.TOML.parse(toml())).toMatchObject({ mcp_servers: { other: { command: "x" }, figma: { command: join(home, "omp"), args, env, startup_timeout_sec: 60 } } });
    expect(toml().startsWith(mine)).toBe(true);
    expect([claudeConfig(), existsSync(join(home, ".omp"))]).toEqual([before, false]);
    // the key given for one is not asked for again
    expect(offer(body, "figma", "claude")!.key).toBeUndefined();
    ({ body } = await call(figma("install", undefined, "claude"), at));
    expect(states(body)).toEqual(["available", "installed", "installed"]);
    expect(claudeConfig()).toEqual({ ...before, mcpServers: { ...before.mcpServers, figma: { type: "stdio", command: join(home, "omp"), args, env } } });
    expect(JSON.stringify(ran.map((each) => each.args))).not.toContain("figd_");
    expect(states((await call(figma("remove", undefined, "codex"), at)).body)).toEqual(["available", "installed", "available"]);
    expect(toml()).toBe(mine);
    await call(figma("remove", undefined, "claude"), at);
    expect([claudeConfig(), recorded()]).toEqual([before, { claude: [], codex: [] }]);
  });
  it("with its key in a header is written as each agent has it, and the key found there again", async () => {
    const at = all(), headers = { Authorization: "Bearer serp_abcdefgh" }, url = "https://mcp.serpapi.com/mcp";
    expect((await call(change("install", "serpapi"), at)).body.error!.code).toBe("key_needed");
    await call(change("install", "serpapi", "codex", "serp_abcdefgh"), at);
    expect(Bun.TOML.parse(toml())).toEqual({ mcp_servers: { serpapi: { url, http_headers: headers } } });
    await call(change("install", "serpapi", "claude"), at);
    expect(states((await call(change("install", "serpapi", "omp"), at)).body, "serpapi")).toEqual(["installed", "installed", "installed"]);
    expect([config().mcpServers.serpapi, claudeConfig().mcpServers.serpapi]).toEqual([{ type: "http", url, headers }, { type: "http", url, headers }]);
    expect(started.at(-1)).toMatchObject({ url, headers });
  });
  it("is updated in one agent alone", async () => {
    const at = all();
    await call(figma("install", "figd_abcdefgh"), at); await call(figma("install", undefined, "claude"), at);
    mcps = [{ ...FIGMA, server: { ...FIGMA.server, package: "figma-developer-mcp@0.14.0" } }];
    expect(states((await call(undefined, at)).body)).toEqual(["outdated", "outdated", "available"]);
    expect(states((await call(figma("install", undefined, "claude"), at)).body)).toEqual(["outdated", "installed", "available"]);
    expect(claudeConfig().mcpServers.figma).toMatchObject({ args: ["x", "figma-developer-mcp@0.14.0", "--stdio"], env: { FIGMA_API_KEY: "figd_abcdefgh" } });
  });
  it("can still be removed once the market has dropped it", async () => {
    await call(figma("install", "figd_abcdefgh")); mcps = [];
    expect((await call()).body.agents[0]!.mcps).toEqual([{ id: "figma", title: "figma", description: "", state: "installed" }]);
    expect((await call(figma("remove"))).body.agents[0]!.mcps).toEqual([]);
  });
  it("of the person's own in one agent stays, and another can have it", async () => {
    const at = all(), theirs = '[mcp_servers.figma]\nurl = "https://theirs"\n';
    writeFileSync(join(home, ".codex", "config.toml"), theirs);
    expect(states((await call(figma("install", "figd_abcdefgh"), at)).body)).toEqual(["installed", "available", "own"]);
    expect((await call(figma("install", undefined, "codex"), at)).body.error!.code).toBe("taken");
    await call(figma("remove", undefined, "codex"), at);
    expect(toml()).toBe(theirs);
  });
  it("that Claude Code does not take is not said to be there", async () => {
    const at = all(); claudeRefuses = true;
    expect((await call(figma("install", "figd_abcdefgh", "claude"), at)).body.error!.code).toBe("unwritable");
    expect(states((await call(undefined, at)).body)).toEqual(["available", "available", "available"]);
    claudeRefuses = false; await call(figma("install", "figd_abcdefgh", "claude"), at); claudeRefuses = true;
    expect((await call(figma("remove", undefined, "claude"), at)).body.error!.code).toBe("unwritable");
    expect(state((await call(undefined, at)).body, "figma", "claude")).toBe("installed");
  });
  it("leaves a Codex or Claude Code whose settings it cannot read alone, and the others can be used", async () => {
    const at = all();
    writeFileSync(join(home, ".codex", "config.toml"), "= broken"); writeFileSync(join(home, ".claude.json"), "{");
    const { body } = await call(figma("install", "figd_abcdefgh"), at);
    expect(state(body)).toBe("installed");
    expect(body.agents.map(({ unreadable }) => unreadable)).toEqual([undefined, join(home, ".claude.json"), join(home, ".codex", "config.toml")]);
    for (const agent of ["claude", "codex"] as const) expect((await call(figma("install", "figd_abcdefgh", agent), at)).body.error!.code).toBe("agent_config");
    expect([toml(), readFileSync(join(home, ".claude.json"), "utf8"), ran]).toEqual(["= broken", "{", []]);
  });
  it("is not put into an agent this PC does not have", async () => {
    expect((await call(figma("install", "figd_abcdefgh", "codex"))).body.error!.code).toBe("gone");
    expect(existsSync(join(home, ".codex"))).toBe(false);
  });
  it.each<[string, string, string]>([
    ["Codex wrote it out again", '[a]\nx = 1\n\n[mcp_servers.figma]\ncommand = "o"\nargs = [\n  "x",\n]\n\n[mcp_servers.figma.env]\nK = "v"\n\n[mcp_servers."figma".tools.a]\ny = 1\n\n# b\n[b]\nz = 2\n', "[a]\nx = 1\n\n# b\n[b]\nz = 2\n"],
    ["another's name begins the same", '[mcp_servers.figma-two]\ncommand = "o"\n\n[mcp_servers.figma]\ncommand = "o"\n', '[mcp_servers.figma-two]\ncommand = "o"\n'],
  ])("goes out of Codex's file whole where %s", async (_what, text, left) => {
    mkdirSync(join(home, ".codex"), { recursive: true }); const file = join(home, ".codex", "config.toml");
    writeFileSync(file, text); await codexHome(join(home, ".codex")).remove("figma");
    expect(readFileSync(file, "utf8")).toBe(left);
  });
  it("is not taken out of a Codex file laid out another way", () => {
    mkdirSync(join(home, ".codex"), { recursive: true }); const text = 'mcp_servers = { figma = { command = "o" } }\n';
    writeFileSync(join(home, ".codex", "config.toml"), text);
    expect(() => codexHome(join(home, ".codex")).remove("figma")).toThrow();
    expect(readFileSync(join(home, ".codex", "config.toml"), "utf8")).toBe(text);
  });
  it("that wants a sign-in says so first, and OMP is given what allowing it brought", async () => {
    mcps = [SIGNED]; wants = true;
    expect((await call(figma("install"))).body.error!.code).toBe("sign_in");
    expect([given, existsSync(join(home, ".omp"))]).toEqual([[], false]);
    const kept = "mcp_oauth:profile:default:https://mcp.figma.com/mcp";
    expect(state((await call({ ...figma("install"), signIn: true })).body)).toBe("installed");
    expect(config().mcpServers.figma).toEqual({ type: "http", url: "https://mcp.figma.com/mcp" });
    expect(given[0]).toBe(`auth-broker logout ${kept}`);
    expect(JSON.parse(given[1]!.replace("auth import - ", ""))).toEqual({ version: 1, credentials: [{ provider: kept, credential: { type: "oauth", access: "a1", refresh: "r1", expires: 1, tokenUrl: "https://t", authorizationUrl: "https://a", clientId: "c", resource: "https://mcp.figma.com/mcp" } }] });
    given = [];
    expect(state((await call(figma("remove"))).body)).toBe("available");
    expect(given).toEqual([`auth-broker logout ${kept}`]);
  });
  it("is signed in to by Claude Code's and Codex's own command, and not left there where nobody allowed it", async () => {
    const at = all(); mcps = [SIGNED]; wants = true; allows = false;
    for (const agent of ["claude", "codex"] as const) expect((await call({ ...figma("install", undefined, agent), signIn: true }, at)).body.error!.code).toBe("not_signed_in");
    expect(states((await call(undefined, at)).body)).toEqual(["available", "available", "available"]);
    allows = true; logins = [];
    for (const agent of ["claude", "codex"] as const) await call({ ...figma("install", undefined, agent), signIn: true }, at);
    expect(states((await call(undefined, at)).body)).toEqual(["available", "installed", "installed"]);
    expect([logins, given]).toEqual([[["mcp", "login", "figma"], ["mcp", "login", "figma"]], []]);
    expect(Bun.TOML.parse(toml())).toEqual({ mcp_servers: { figma: { url: "https://mcp.figma.com/mcp" } } });
    await call(figma("remove", undefined, "codex"), at);
    expect(logins.at(-1)).toEqual(["mcp", "logout", "figma"]);
  });
  it("that had a key keeps working until its sign-in is allowed", async () => {
    const at = all(); await call(figma("install", "figd_abcdefgh", "claude"), at);
    mcps = [SIGNED]; wants = true; allows = false;
    expect(state((await call(undefined, at)).body, "figma", "claude")).toBe("outdated");
    expect((await call({ ...figma("install", undefined, "claude"), signIn: true }, at)).body.error!.code).toBe("not_signed_in");
    expect(claudeConfig().mcpServers.figma.env.FIGMA_API_KEY).toBe("figd_abcdefgh");
    allows = true;
    expect(state((await call({ ...figma("install", undefined, "claude"), signIn: true }, at)).body, "figma", "claude")).toBe("installed");
    expect(claudeConfig().mcpServers.figma).toEqual({ type: "http", url: "https://mcp.figma.com/mcp" });
  });
  it("stops waiting when it is called off, and says an OMP that cannot take it is old", async () => {
    mcps = [SIGNED]; wants = true; allows = false;
    const waiting = call({ ...figma("install"), signIn: true });
    await asking.promise;
    expect((await call({ action: "cancel", kind: "mcp", id: "figma" })).status).toBe(200);
    expect((await waiting).body.error!.code).toBe("not_signed_in");
    ompKnows = false;
    expect((await call({ ...figma("install"), signIn: true })).body.error!.code).toBe("omp_old");
    expect(given).toEqual([]);
    cancelSignIn();
  });
  it("answering 401 wants a sign-in, unless its key is what it refuses", async () => {
    const shut = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("", { status: 401, headers: { "www-authenticate": "Bearer x" } }) });
    try {
      const entry = { type: "http", url: `http://127.0.0.1:${shut.port}/` };
      expect(await tryMcp(entry, { cwd: home }).catch((error: unknown) => error)).toMatchObject({ challenge: "Bearer x" });
      expect(await tryMcp({ ...entry, headers: { A: "b" } }, { cwd: home }).catch((error: unknown) => error)).not.toBeInstanceOf(McpWantsSignIn);
    } finally { await shut.stop(true); }
  });
  it("needs OMP", async () => { expect((await call(figma("install", "figd_abcdefgh"), { ...places(), find: async () => null })).body.error!.code).toBe("omp_missing"); });
  it("is run by a Bun or an npx of the person's where OMP is a script", async () => {
    const has = (...programs: string[]) => async (program: string) => programs.includes(program) ? `/${program}` : null;
    const version = async () => ({ stdout: "omp/19.8.14", exitCode: 0 });
    expect((await findRunner(has("omp", "bun", "npx"), version))?.command).toBe("/bun");
    expect(await findRunner(has("omp", "npx"), version)).toEqual({ command: "/npx", args: ["-y"], env: {} });
    expect(await findRunner(has("omp"), version)).toBeNull();
  });
  it("may name one version of a package and nothing that runs otherwise", () => {
    const read = (server: unknown, more = {}) => readCatalog({ skills: [], mcps: [{ id: "x", title: "x", server, ...more }] }).mcps.length;
    expect(read({ type: "npm", package: "@a/b@1.2.3", args: [] })).toBe(1);
    for (const server of [{ type: "npm", package: "a@latest" }, { type: "npm", package: "a" }, { type: "npm", package: "https://e/a.tgz" }, { type: "npm", package: "a@1.0.0", env: { NODE_OPTIONS: "x" } }, { type: "npm", package: "a@1.0.0", env: { A: "!x" } }, { type: "stdio", command: "sh" }, { type: "http", url: "http://a" }]) expect(read(server)).toBe(0);
    const key = { label: "", url: "https://a" }, inHeader = { type: "http_key", url: "https://a", header: "X-Key", prefix: "" };
    expect(read(inHeader, { key })).toBe(1);
    for (const [server, more] of [[inHeader, {}], [inHeader, { key: { ...key, env: "A" } }], [{ ...inHeader, header: "a\nb" }, { key }], [{ ...inHeader, prefix: "x" }, { key }], [{ ...inHeader, url: "http://a" }, { key }]] as const) expect(read(server, more)).toBe(0);
    expect(read({ type: "npm", package: "a@1.0.0" }, { key: { env: "PATH", label: "", url: "https://a" } })).toBe(0);
  });
});

describe("the ProtoHub", () => {
  it("none: no market, and nobody is asked", async () => {
    expect((await call(undefined, { ...places(), env: {} })).body).toEqual({ offered: false, skills: [], agents: [] });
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
