/**
 * [local patch: skill-market] Settings › Skill market: asks the ProtoHub this build signs in to what it offers, and
 * installs what the person picks. The desktop app names that ProtoHub and the file its sign-in is in (OVIS_MARKET_*,
 * apps/desktop/src/protohub.ts); without them there is no market. One change runs at a time.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MarketAgent, MarketAgentId, MarketChange, MarketErrorCode, MarketItem, MarketResponse } from "../../../../packages/protocol/market.ts";
import { claudeHome, codexHome, isFolder } from "./mcp-agents.ts";
import { byAddress, findRunner, KEY, McpConfigUnreadable, McpDidNotStart, mcpEntry, namedIn, ompHome, putMcp, recordFile, savedKey, stateIn, takeMcp, tryMcp, type Entry, type McpHome, type McpOffer, type Run } from "./mcp.ts";
import { dropOmpLogin, giveOmpLogin, McpWantsSignIn, NotSignedIn, ompTakesLogins, SIGN_IN_MS, signIn } from "./sign-in.ts";
import { installedSkills, installSkill, removeSkill, SkillTaken } from "./skills.ts";
import { MAX_BYTES, readSkillArchive } from "./zip.ts";

export class MarketError extends Error {
  constructor(readonly code: MarketErrorCode, detail: string = code) { super(detail); }
}

export interface MarketPlaces {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** the folders coding agents read a person's skills from (agent-skills.ts) */
  readonly skillFolders: readonly string[];
  /** OMP's own folder */
  readonly ompDir: string | null;
  readonly find: (program: string) => Promise<string | null>;
  readonly run: Run;
  readonly start?: typeof tryMcp;
  /** opens a page in this PC's browser */
  readonly open: (url: string) => Promise<unknown>;
  /** runs an agent's own sign-in command to its end; whether it signed in */
  readonly login: (program: string, args: readonly string[], signal: AbortSignal) => Promise<boolean>;
  readonly signIn?: typeof signIn;
}

/** by its archive, or by the repository OMP installs it from */
interface SkillOffer { id: string; title: string; description: string; sha256?: string; repo?: string; commit?: string; rev?: string }
interface Catalog { skills: SkillOffer[]; mcps: McpOffer[] }

const PATH = "/api/connect/ovis/market";
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => typeof value === "string" ? value : "";
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const https = (value: unknown): value is string => { try { return typeof value === "string" && new URL(value).protocol === "https:"; } catch { return false; } };

/** `name@1.2.3`: always one version, from the npm registry */
const PACKAGE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+$/;
/** a repository's own page alone: it goes into what OMP is told */
const REPO = /^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/, MCP_ID = /^[a-z][a-z0-9-]{0,31}$/, VARIABLE = /^[A-Z][A-Z0-9_]*$/, HEADER = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
/** those would change what the runner itself does */
const RUNNER_VARIABLE = /^(BUN|NODE|NPM|npm|LD|DYLD|PATH$|HOME$)/;

function readMcpOffer(value: unknown): McpOffer | null {
  if (!isRecord(value) || !MCP_ID.test(text(value["id"])) || !isRecord(value["server"])) return null;
  const { server, key } = value, about = { id: text(value["id"]), title: text(value["title"]) || text(value["id"]), description: text(value["description"]) };
  const inHeader = server["type"] === "http_key", variable = text(isRecord(key) ? key["env"] : undefined);
  if (key !== undefined && !(isRecord(key) && https(key["url"]) && (inHeader ? variable === "" : VARIABLE.test(variable) && !RUNNER_VARIABLE.test(variable)))) return null;
  const asks = isRecord(key) ? { key: { ...(inHeader ? {} : { env: variable }), label: text(key["label"]), url: text(key["url"]), ...(text(key["hint"]) === "" ? {} : { hint: text(key["hint"]) }) } } : {};
  if (inHeader) {
    const name = text(server["header"]), prefix = text(server["prefix"]);
    return key !== undefined && https(server["url"]) && HEADER.test(name) && (prefix === "" || prefix === "Bearer ") ? { ...about, server: { type: "http", url: server["url"], header: { name, prefix } }, ...asks } : null;
  }
  if (server["type"] === "http") return https(server["url"]) ? { ...about, server: { type: "http", url: server["url"] } } : null;
  const args = server["args"] ?? [], env = server["env"] ?? {};
  if (server["type"] !== "npm" || !PACKAGE.test(text(server["package"])) || !strings(args) || !isRecord(env)) return null;
  if (!Object.entries(env).every(([name, set]) => VARIABLE.test(name) && !RUNNER_VARIABLE.test(name) && typeof set === "string" && /^[\w.,:/-]*$/.test(set))) return null;
  return { ...about, server: { type: "npm", package: text(server["package"]), args, env: env as Record<string, string> }, ...asks };
}

/** What a ProtoHub says it offers; an entry this Ovis cannot read (a later kind) is left out. */
export function readCatalog(value: unknown): Catalog {
  if (!isRecord(value) || !Array.isArray(value["skills"]) || !Array.isArray(value["mcps"])) throw new MarketError("unreachable", "not a market");
  return {
    skills: value["skills"].flatMap((item: unknown): SkillOffer[] => {
      if (!isRecord(item) || !ID.test(text(item["id"]))) return [];
      const about = { id: text(item["id"]), title: text(item["title"]) || text(item["id"]), description: text(item["description"]) };
      if (/^[0-9a-f]{64}$/.test(text(item["sha256"]))) return [{ ...about, sha256: text(item["sha256"]) }];
      if (!REPO.test(text(item["repo"]))) return [];
      const known = /^[0-9a-f]{40}$/.test(text(item["commit"])) && /^[0-9a-f]{64}$/.test(text(item["rev"]));
      return [{ ...about, repo: text(item["repo"]), ...(known ? { commit: text(item["commit"]), rev: text(item["rev"]) } : {}) }];
    }),
    mcps: value["mcps"].flatMap((item: unknown) => { const offer = readMcpOffer(item); return offer === null ? [] : [offer]; }),
  };
}

export const marketOffered = (env: MarketPlaces["env"]): boolean => Boolean(env["OVIS_MARKET_URL"]);

/** From the first of the ProtoHub's addresses that answers. */
async function ask(env: MarketPlaces["env"], path: string, timeoutMs: number): Promise<Response> {
  let token = "";
  try { token = readFileSync(env["OVIS_MARKET_TOKEN_FILE"] ?? "", "utf8").trim(); } catch { /* not signed in */ }
  if (token === "") throw new MarketError("signed_out");
  let failed = "";
  for (const base of [env["OVIS_MARKET_URL"], env["OVIS_MARKET_FALLBACK_URL"]]) {
    if (!base) continue;
    try {
      const answer = await fetch(base + PATH + path, { headers: { authorization: `Bearer ${token}` }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
      if (answer.ok) return answer;
      await answer.body?.cancel();
      if (answer.status === 401 || answer.status === 403) throw new MarketError("signed_out");
      if (answer.status === 404) throw new MarketError("gone");
      failed = `answered ${answer.status}`;
    } catch (error) {
      if (error instanceof MarketError) throw error;
      failed = error instanceof Error ? error.message : String(error);
    }
  }
  throw new MarketError("unreachable", failed);
}

async function fetchCatalog(places: MarketPlaces): Promise<Catalog> {
  const answer = await ask(places.env, "", 20_000);
  try { return readCatalog(await answer.json()); }
  catch (error) { throw error instanceof MarketError ? error : new MarketError("unreachable"); }
}

const configHome = ({ home, env }: MarketPlaces): string => env["XDG_CONFIG_HOME"] || join(home, ".config");
const backups = (places: MarketPlaces): string => join(configHome(places), "ovis", "market-backup");

interface McpHomes { homes: McpHome[]; record: string }
/** OMP, then each of the other two this PC has and has used. */
async function homesOf({ home, env, ompDir, find, run }: MarketPlaces, configHome: string): Promise<McpHomes> {
  const claudeDir = env["CLAUDE_CONFIG_DIR"] || join(home, ".claude"), codexDir = env["CODEX_HOME"] || join(home, ".codex");
  const [claude, codex] = await Promise.all([isFolder(claudeDir) ? find("claude") : null, isFolder(codexDir) ? find("codex") : null]);
  return { record: recordFile(configHome), homes: [
    ...(ompDir === null ? [] : [ompHome(ompDir)]),
    ...(claude === null ? [] : [claudeHome(join(env["CLAUDE_CONFIG_DIR"] || home, ".claude.json"), claude, run)]),
    ...(codex === null ? [] : [codexHome(codexDir, codex)]),
  ] };
}

function agentOf(home: McpHome, { homes, record }: McpHomes, offers: readonly McpOffer[]): MarketAgent {
  const about = { id: home.id, name: home.name };
  try {
    const mcps = offers.map((offer): MarketItem => ({
      id: offer.id, title: offer.title, description: offer.description, state: stateIn(home, record, offer),
      ...(offer.key === undefined || savedKey(homes, record, offer) !== null ? {} : { key: { label: offer.key.label, url: offer.key.url, ...(offer.key.hint === undefined ? {} : { hint: offer.key.hint }) } }),
    }));
    // one the market no longer offers is still the person's to remove
    for (const id of namedIn(home, record)) if (!mcps.some((item) => item.id === id)) mcps.push({ id, title: id, description: "", state: "installed" });
    return { ...about, mcps };
  } catch (error) {
    if (!(error instanceof McpConfigUnreadable)) throw error;
    return { ...about, mcps: [], unreadable: error.message };
  }
}

async function stateOf(places: MarketPlaces, catalog: Catalog): Promise<MarketResponse> {
  const copies = installedSkills(places.skillFolders), at = await homesOf(places, configHome(places));
  const skills: MarketItem[] = catalog.skills.map(({ id, title, description, sha256, repo, commit, rev }) => {
    const mine = copies.filter(({ record }) => record.id === id);
    const same = repo === undefined ? mine.every(({ record }) => record.sha256 === sha256) : rev === undefined || mine.every(({ record }) => record.rev === rev);
    return { id, title, description, state: mine.length === 0 ? "available" : same ? "installed" : "outdated", ...(repo === undefined ? {} : { repo }), ...(commit === undefined || rev === undefined ? {} : { commit, rev }) };
  });
  // as with an MCP server
  for (const { record: { id, title, description } } of copies) if (!skills.some((item) => item.id === id)) skills.push({ id, title, description, state: "installed" });
  return { offered: true, skills, folders: [...places.skillFolders], backups: backups(places), agents: at.homes.map((home) => agentOf(home, at, catalog.mcps)) };
}

async function pickHome(places: MarketPlaces, agent: MarketAgentId): Promise<McpHomes & { home: McpHome }> {
  const at = await homesOf(places, configHome(places)), home = at.homes.find(({ id }) => id === agent);
  if (home === undefined) throw new MarketError(agent === "omp" ? "omp_missing" : "gone");
  return { ...at, home };
}

let signing: AbortController | null = null;
export const cancelSignIn = (): void => signing?.abort();

/** Signs `home`'s agent in to the server at `url` and writes its entry; whatever was there is back where nobody allowed it. */
async function putSignedIn(places: MarketPlaces, home: McpHome, record: string, id: string, entry: Entry, url: string, challenge: string): Promise<void> {
  const asked = new AbortController(), signal = AbortSignal.any([asked.signal, AbortSignal.timeout(SIGN_IN_MS)]);
  signing = asked;
  try {
    if (home.session === undefined) {
      const omp = await places.find("omp");
      if (omp === null) throw new MarketError("omp_missing");
      if (!await ompTakesLogins(omp, places.run)) throw new MarketError("omp_old");
      const login = await (places.signIn ?? signIn)(url, challenge, { open: places.open, signal });
      await giveOmpLogin(omp, places.run, url, login);
      await putMcp(home, record, id, entry);
      return;
    }
    const before = home.read(id);
    await putMcp(home, record, id, entry);
    if (await places.login(home.session.program, home.session.login(id), signal)) return;
    await (before === undefined ? takeMcp(home, record, id) : putMcp(home, record, id, before));
    throw new NotSignedIn("nobody allowed it");
  } finally { signing = null; }
}

async function removeMcp(places: MarketPlaces, { home, record }: { home: McpHome; record: string }, id: string): Promise<void> {
  const url = namedIn(home, record).includes(id) ? byAddress(home.read(id)) : null, omp = url === null || home.session !== undefined ? null : await places.find("omp");
  // what signing in left goes too, where the agent still knows the server; one that was never signed in to says so
  if (url !== null && home.session !== undefined) await places.run(home.session.program, home.session.logout(id)).catch(() => undefined);
  if (url !== null && omp !== null) await dropOmpLogin(omp, places.run, url).catch(() => undefined);
  await takeMcp(home, record, id);
}

async function installMcp(places: MarketPlaces, offer: McpOffer, agent: MarketAgentId, given: string | undefined, maySignIn: boolean): Promise<void> {
  const { homes, record, home } = await pickHome(places, agent);
  if (agent === "omp" && (await places.find("omp")) === null) throw new MarketError("omp_missing");
  if (stateIn(home, record, offer) === "own") throw new MarketError("taken", offer.id);
  const key = given?.trim() || savedKey(homes, record, offer);
  if (offer.key !== undefined && (key === null || !KEY.test(key))) throw new MarketError("key_needed");
  const runner = offer.server.type === "npm" ? await findRunner(places.find, places.run) : null;
  if (offer.server.type === "npm" && runner === null) throw new MarketError("omp_missing");
  const entry = mcpEntry(offer, runner, key);
  try { await (places.start ?? tryMcp)(entry, { cwd: places.home }); }
  catch (error) {
    if (!(error instanceof McpWantsSignIn) || offer.server.type !== "http") throw error;
    if (!maySignIn) throw new MarketError("sign_in");
    return putSignedIn(places, home, record, offer.id, entry, offer.server.url, error.challenge);
  }
  await putMcp(home, record, offer.id, entry);
}

async function apply(places: MarketPlaces, change: MarketChange): Promise<MarketResponse> {
  const catalog = await fetchCatalog(places);
  if (change.kind === "mcp") {
    if (change.action === "remove") {
      await removeMcp(places, await pickHome(places, change.agent ?? "omp"), change.id);
    } else {
      const offer = catalog.mcps.find(({ id }) => id === change.id);
      if (offer === undefined) throw new MarketError("gone");
      await installMcp(places, offer, change.agent ?? "omp", change.key, change.signIn === true);
    }
  } else if (change.action === "remove") removeSkill(places.skillFolders, backups(places), change.id);
  else {
    const offer = catalog.skills.find(({ id }) => id === change.id);
    // one that is only on GitHub is OMP's to install, in the chat the page opens
    if (offer?.sha256 === undefined) throw new MarketError("gone");
    const answer = await ask(places.env, `/skills/${encodeURIComponent(offer.id)}`, 120_000);
    if (Number(answer.headers.get("content-length") ?? 0) > MAX_BYTES) throw new MarketError("unsafe", "too large");
    let zip: Buffer;
    try { zip = Buffer.from(await answer.arrayBuffer()); } catch { throw new MarketError("unreachable"); }
    if (createHash("sha256").update(zip).digest("hex") !== offer.sha256) throw new MarketError("unsafe", "not the archive the market names");
    let archive;
    try { archive = readSkillArchive(zip); } catch (error) { throw new MarketError("unsafe", error instanceof Error ? error.message : String(error)); }
    installSkill(places.skillFolders, backups(places), archive, { id: offer.id, title: offer.title, description: offer.description, sha256: offer.sha256 });
  }
  return stateOf(places, catalog);
}

const worded = (error: unknown): MarketError => error instanceof MarketError ? error
  : error instanceof SkillTaken ? new MarketError("taken", error.message)
  : error instanceof McpConfigUnreadable ? new MarketError("agent_config", error.message)
  : error instanceof NotSignedIn ? new MarketError("not_signed_in", error.message)
  : error instanceof McpDidNotStart ? new MarketError("no_start", error.message)
  : new MarketError("unwritable", error instanceof Error ? error.message : String(error));

export async function readMarket(places: MarketPlaces): Promise<MarketResponse> {
  try { return await stateOf(places, await fetchCatalog(places)); } catch (error) { throw worded(error); }
}

let last: Promise<unknown> = Promise.resolve();
export function changeMarket(places: MarketPlaces, change: MarketChange): Promise<MarketResponse> {
  const run = last.then(() => apply(places, change)).catch((error: unknown) => { throw worded(error); });
  last = run.catch(() => undefined);
  return run;
}
