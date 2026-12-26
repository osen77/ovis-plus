/**
 * [local patch: skill-market] Settings › Skill market: asks the ProtoHub this build signs in to what it offers, and
 * installs what the person picks. The desktop app names that ProtoHub and the file its sign-in is in (OVIS_MARKET_*,
 * apps/desktop/src/protohub.ts); without them there is no market. One change runs at a time.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MarketChange, MarketErrorCode, MarketItem, MarketResponse } from "../../../../packages/protocol/market.ts";
import { findRunner, KEY, McpConfigUnreadable, McpDidNotStart, mcpEntry, mcpFiles, mcpState, removeMcp, savedKey, tryMcp, writeMcp, type McpFiles, type McpOffer } from "./mcp.ts";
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
  readonly version: (program: string, env: Record<string, string>) => Promise<string>;
  readonly start?: typeof tryMcp;
}

interface SkillOffer { id: string; title: string; description: string; sha256: string }
interface Catalog { skills: SkillOffer[]; mcps: McpOffer[] }

const PATH = "/api/connect/ovis/market";
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => typeof value === "string" ? value : "";
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const https = (value: unknown): value is string => { try { return typeof value === "string" && new URL(value).protocol === "https:"; } catch { return false; } };

/** `name@1.2.3`: always one version, from the npm registry */
const PACKAGE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/, MCP_ID = /^[a-z][a-z0-9-]{0,31}$/, VARIABLE = /^[A-Z][A-Z0-9_]*$/;
/** those would change what the runner itself does */
const RUNNER_VARIABLE = /^(BUN|NODE|NPM|npm|LD|DYLD|PATH$|HOME$)/;

function readMcpOffer(value: unknown): McpOffer | null {
  if (!isRecord(value) || !MCP_ID.test(text(value["id"])) || !isRecord(value["server"])) return null;
  const { server, key } = value, about = { id: text(value["id"]), title: text(value["title"]) || text(value["id"]), description: text(value["description"]) };
  if (key !== undefined && !(isRecord(key) && VARIABLE.test(text(key["env"])) && !RUNNER_VARIABLE.test(text(key["env"])) && https(key["url"]))) return null;
  const asks = isRecord(key) ? { key: { env: text(key["env"]), label: text(key["label"]), url: text(key["url"]), ...(text(key["hint"]) === "" ? {} : { hint: text(key["hint"]) }) } } : {};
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
    skills: value["skills"].flatMap((item: unknown) => isRecord(item) && ID.test(text(item["id"])) && /^[0-9a-f]{64}$/.test(text(item["sha256"]))
      ? [{ id: text(item["id"]), title: text(item["title"]) || text(item["id"]), description: text(item["description"]), sha256: text(item["sha256"]) }] : []),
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
const filesOf = (places: MarketPlaces): McpFiles | null => places.ompDir === null ? null : mcpFiles(places.ompDir, configHome(places));

function stateOf(places: MarketPlaces, catalog: Catalog): MarketResponse {
  const copies = installedSkills(places.skillFolders), files = filesOf(places);
  const skills: MarketItem[] = catalog.skills.map(({ id, title, description, sha256 }) => {
    const mine = copies.filter(({ record }) => record.id === id);
    return { id, title, description, state: mine.length === 0 ? "available" : mine.every(({ record }) => record.sha256 === sha256) ? "installed" : "outdated" };
  });
  // one the market no longer offers is still the person's to remove
  for (const { record: { id, title, description } } of copies) if (!skills.some((item) => item.id === id)) skills.push({ id, title, description, state: "installed" });
  return { offered: true, skills, mcps: catalog.mcps.map((offer) => ({
    id: offer.id, title: offer.title, description: offer.description, state: files === null ? "available" : mcpState(files, offer),
    ...(offer.key ? { key: { label: offer.key.label, url: offer.key.url, ...(offer.key.hint === undefined ? {} : { hint: offer.key.hint }) } } : {}),
  })) };
}

async function installMcp(places: MarketPlaces, offer: McpOffer, given: string | undefined): Promise<void> {
  const files = filesOf(places);
  if (files === null || (await places.find("omp")) === null) throw new MarketError("omp_missing");
  if (mcpState(files, offer) === "own") throw new MarketError("taken", files.config);
  const key = given?.trim() || savedKey(files, offer);
  if (offer.key !== undefined && (key === null || !KEY.test(key))) throw new MarketError("key_needed");
  const runner = offer.server.type === "npm" ? await findRunner(places.find, places.version) : null;
  if (offer.server.type === "npm" && runner === null) throw new MarketError("omp_missing");
  const entry = mcpEntry(offer, runner, key);
  await (places.start ?? tryMcp)(entry, { cwd: places.home });
  writeMcp(files, offer.id, entry);
}

async function apply(places: MarketPlaces, change: MarketChange): Promise<MarketResponse> {
  const catalog = await fetchCatalog(places);
  if (change.kind === "mcp") {
    const files = filesOf(places);
    if (change.action === "remove") { if (files !== null) removeMcp(files, change.id); }
    else {
      const offer = catalog.mcps.find(({ id }) => id === change.id);
      if (offer === undefined) throw new MarketError("gone");
      await installMcp(places, offer, change.key);
    }
  } else if (change.action === "remove") removeSkill(places.skillFolders, backups(places), change.id);
  else {
    const offer = catalog.skills.find(({ id }) => id === change.id);
    if (offer === undefined) throw new MarketError("gone");
    const answer = await ask(places.env, `/skills/${encodeURIComponent(offer.id)}`, 120_000);
    if (Number(answer.headers.get("content-length") ?? 0) > MAX_BYTES) throw new MarketError("unsafe", "too large");
    let zip: Buffer;
    try { zip = Buffer.from(await answer.arrayBuffer()); } catch { throw new MarketError("unreachable"); }
    if (createHash("sha256").update(zip).digest("hex") !== offer.sha256) throw new MarketError("unsafe", "not the archive the market names");
    let archive;
    try { archive = readSkillArchive(zip); } catch (error) { throw new MarketError("unsafe", error instanceof Error ? error.message : String(error)); }
    installSkill(places.skillFolders, backups(places), archive, offer);
  }
  return stateOf(places, catalog);
}

const worded = (error: unknown): MarketError => error instanceof MarketError ? error
  : error instanceof SkillTaken ? new MarketError("taken", error.message)
  : error instanceof McpConfigUnreadable ? new MarketError("omp_config", error.message)
  : error instanceof McpDidNotStart ? new MarketError("no_start", error.message)
  : new MarketError("unwritable", error instanceof Error ? error.message : String(error));

export async function readMarket(places: MarketPlaces): Promise<MarketResponse> {
  try { return stateOf(places, await fetchCatalog(places)); } catch (error) { throw worded(error); }
}

let last: Promise<unknown> = Promise.resolve();
export function changeMarket(places: MarketPlaces, change: MarketChange): Promise<MarketResponse> {
  const run = last.then(() => apply(places, change)).catch((error: unknown) => { throw worded(error); });
  last = run.catch(() => undefined);
  return run;
}
