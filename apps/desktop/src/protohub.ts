/**
 * [local patch: protohub-connect] First start of a build made for a ProtoHub: sign in there in the system browser, then
 * install OMP and write its models and key, then ph-cli signed in, so the app opens ready to use.
 *
 * The ProtoHub's address comes from the build (scripts/build.ts writes `protohub.json` beside the server); a build
 * without one never shows any of this. The key is asked for with a one-time code bound to this app by PKCE (RFC 7636),
 * and never logged. What OMP already has stays: other providers, and every setting the person made.
 */
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
// @ts-expect-error js-yaml (electron-updater's own, bundled with it) ships no types and the lockfile stays as it is
import * as yaml from "js-yaml";
import { addToProfile, profileOf } from "./terminalCommand.ts";

const { dump, load } = yaml as { dump(value: unknown, options?: { lineWidth?: number }): string; load(text: string): unknown };

export const PROTOHUB_FILE = "protohub.json";
/** older ones do not know imageCountBudget, which the config sets */
export const MIN_OMP = [19, 3, 0] as const;
const PROVIDER = "toolpai";
/** all a ProtoHub may set: nothing here names a program or a file */
const SETTINGS = ["disabledProviders", "providers.cacheRetention", "modelRoles", "compaction.thresholdTokens", "hideThinkingBlock", "checkpoint.enabled"] as const;
const PROVIDER_KEYS = ["baseUrl", "api", "auth", "authHeader", "disableStrictTools", "discovery", "modelOverrides"] as const;
/** what may be said of one model: a header there could be a command to OMP */
const MODEL_KEYS = ["reasoning", "input", "contextWindow", "maxTokens", "imageCountBudget", "tokenizer"] as const;

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * What the build was made for: the ProtoHub to sign in to, a second address of the same one for while the first cannot
 * be reached, and the relay phones come in through with the page they open.
 */
export interface BuildFor { url: string | null; fallback: string | null; relay: string | null; relayApp: string | null }

/** `protohub.json` of the build; OVIS_PROTOHUB_URL replaces its ProtoHub while developing, with OVIS_PROTOHUB_FALLBACK_URL its second address */
export function builtFor(resources: string, env: Record<string, string | undefined>): BuildFor {
  let file: unknown = null;
  try { file = JSON.parse(readFileSync(join(resources, PROTOHUB_FILE), "utf8")); } catch { /* a build for no ProtoHub */ }
  const named = (name: string): string | null => isRecord(file) && typeof file[name] === "string" ? file[name] : null;
  const other = env["OVIS_PROTOHUB_URL"]?.trim();
  const url = checkedUrl(other || named("url") || "");
  // the build's second address is its own ProtoHub's, not that of one named here
  const fallback = checkedUrl((other ? env["OVIS_PROTOHUB_FALLBACK_URL"]?.trim() : named("fallback")) || "");
  return { url, fallback: url === null || fallback === url ? null : fallback, relay: originOf(named("relay"), "wss:"), relayApp: originOf(named("relayApp"), "https:") };
}

/**
 * what the server reads from its environment: the relay's address, with no sign-in to Ovis's own accounts beside it (a
 * phone pairs by QR code), and usage counts off until Settings turns them on. A name the person set stays
 */
export function buildEnv({ url, relay, relayApp }: BuildFor, env: Record<string, string | undefined>): Record<string, string> {
  return {
    ...(relay === null || env["OVIS_RELAY_URL"] ? {} : { OVIS_RELAY_URL: relay, ...(relayApp !== null && !env["OVIS_RELAY_APP_URL"] ? { OVIS_RELAY_APP_URL: relayApp } : {}), ...(env["OVIS_ACCOUNT_SERVICE_URL"] ? {} : { OVIS_ACCOUNT_SERVICE_URL: "off" }) }),
    ...(url === null || env["OVIS_TELEMETRY_DEFAULT"] ? {} : { OVIS_TELEMETRY_DEFAULT: "0" }),
  };
}

/** where the server asks for the skill market (local patch skill-market): this ProtoHub, shown the sign-in kept in `tokenFile` */
export function marketEnv({ url, fallback }: BuildFor, tokenFile: string): Record<string, string> {
  return url === null ? {} : { OVIS_MARKET_URL: url, ...(fallback === null ? {} : { OVIS_MARKET_FALLBACK_URL: fallback }), OVIS_MARKET_TOKEN_FILE: tokenFile };
}

export function originOf(value: string | null | undefined, protocol: "wss:" | "https:"): string | null {
  try {
    const url = new URL(value ?? "");
    return url.protocol === protocol && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash ? `${url.protocol}//${url.host}` : null;
  } catch { return null; }
}

export function checkedUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1")) return null;
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch { return null; }
}

/** Whether anything answers there: an address that moved on is silent, or answers with another's certificate. */
export async function reaches(base: string, get: (url: string, init: RequestInit) => Promise<unknown> = fetch): Promise<boolean> {
  try {
    await get(`${base}/health`, { method: "HEAD", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(5_000) });
    return true;
  } catch { return false; }
}

/**
 * The ProtoHub's addresses in the order to try them. The first is the fast one and stays first whenever it answers; the
 * second alone while only it does. With neither, the first: its error is the one to show.
 */
export async function entrances(base: string, fallback: string | null, answers: (base: string) => Promise<boolean>): Promise<[string, ...string[]]> {
  if (fallback === null) return [base];
  if (await answers(base)) return [base, fallback];
  return await answers(fallback) ? [fallback] : [base];
}

export type Choice = "connected" | "skipped";
export function readChoice(path: string): Choice | null {
  try {
    const saved: unknown = JSON.parse(readFileSync(path, "utf8"));
    const choice = isRecord(saved) ? saved["choice"] : null;
    return choice === "connected" || choice === "skipped" ? choice : null;
  } catch { return null; }
}
export function writeChoice(path: string, choice: Choice): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ choice }));
}

/**
 * What a signed-in app shows the ProtoHub to read its update files (UPDATES_PATH), the person's model config, which holds
 * no key (SETUP_PATH), and the skill market: it opens those and nothing else.
 * Kept apart from the choice, so an install that failed after the sign-in still leaves an app that updates.
 */
export const UPDATES_PATH = "/api/connect/ovis/updates";
export const SETUP_PATH = "/api/connect/ovis/setup";
const UPDATE_TOKEN = /^ovu_\d{1,20}_[0-9a-f]{64}$/;
export function readUpdateToken(path: string): string | null {
  try {
    const token = readFileSync(path, "utf8").trim();
    return UPDATE_TOKEN.test(token) ? token : null;
  } catch { return null; }
}
export function writeUpdateToken(path: string, token: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${token}\n`, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

export interface Pkce { verifier: string; challenge: string; state: string }
export function pkce(): Pkce {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url"), state: randomBytes(16).toString("base64url") };
}

export function authorizeUrl(base: string, redirectUri: string, { challenge, state }: Pkce): string {
  return `${base}/connect/ovis?${new URLSearchParams({ redirect_uri: redirectUri, state, code_challenge: challenge })}`;
}

/** What a ProtoHub sets OMP up with. `models` are those the roles name, `available` every one this person may use. */
export interface Setup { provider: Json; settings: Json; models: string[]; available: string[] }
export interface Grant extends Setup { username: string; apiKey: string; phCliToken: string | null; updateToken: string | null }

const wrong = (what: string) => new Error(`ProtoHub 返回的配置不对：${what}`);
const pick = (from: Json, names: readonly string[]): Json => Object.fromEntries(names.filter((name) => from[name] !== undefined).map((name) => [name, from[name]]));

/** kept to the names known here */
export function readSetup(setup: unknown): Setup {
  if (!isRecord(setup) || !isRecord(setup["provider"]) || !isRecord(setup["settings"])) throw wrong("setup");
  const config = setup["provider"]["config"];
  if (setup["provider"]["id"] !== PROVIDER || !isRecord(config)) throw wrong("provider");
  if (typeof config["baseUrl"] !== "string" || checkedUrl(config["baseUrl"]) === null) throw wrong("baseUrl");
  const provider = pick(config, PROVIDER_KEYS);
  if (isRecord(provider["modelOverrides"])) provider["modelOverrides"] = Object.fromEntries(Object.entries(provider["modelOverrides"]).flatMap(([id, values]) => isRecord(values) ? [[id, pick(values, MODEL_KEYS)]] : []));
  const settings = pick(setup["settings"], SETTINGS);
  const roles = settings["modelRoles"];
  if (!isRecord(roles) || !Object.values(roles).every((model) => typeof model === "string" && model.startsWith(`${PROVIDER}/`))) throw wrong("modelRoles");
  const available = setup["models"];
  return {
    provider,
    settings,
    models: [...new Set(Object.values(roles) as string[])].map((model) => model.slice(PROVIDER.length + 1)),
    available: Array.isArray(available) ? available.filter((model): model is string => typeof model === "string") : [],
  };
}

/** What the ProtoHub handed over, kept to the names known here; anything unexpected is refused, not passed on to OMP. */
export function readGrant(value: unknown): Grant {
  if (!isRecord(value)) throw wrong("不是对象");
  const { username, apiKey, setup, phCliToken = null, updateToken = null } = value;
  // OMP runs a key that starts with "!" as a command: only plain keys
  if (typeof apiKey !== "string" || !/^[A-Za-z0-9._-]{8,512}$/.test(apiKey)) throw wrong("密钥");
  if (phCliToken !== null && (typeof phCliToken !== "string" || !/^fbat_[A-Za-z0-9_-]{8,512}$/.test(phCliToken))) throw wrong("ph-cli 令牌");
  if (updateToken !== null && (typeof updateToken !== "string" || !UPDATE_TOKEN.test(updateToken))) throw wrong("更新凭据");
  return { ...readSetup(setup), username: typeof username === "string" ? username : "", apiKey, phCliToken, updateToken };
}

/** The code works once, at any of the ProtoHub's addresses: the next is asked only when one gave no answer at all. */
export async function redeem(bases: readonly [string, ...string[]], code: string, redirectUri: string, verifier: string, phCli: boolean, get: (url: string, init: RequestInit) => Promise<Response> = fetch): Promise<Grant> {
  const ask = (base: string) => get(`${base}/api/connect/ovis/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, redirect_uri: redirectUri, code_verifier: verifier, ph_cli: phCli }),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  const [first, ...rest] = bases;
  const response = await rest.reduce((asked, base) => asked.catch(() => ask(base)), ask(first)).catch(() => { throw new Error("连不上 ProtoHub，检查网络后重试。"); });
  if (!response.ok) throw new Error(response.status === 403 ? "这个账号还没有开放模型接入。" : response.status === 400 ? "授权已过期，请重新登录。" : `ProtoHub 暂时没有响应（${response.status}）。`);
  return readGrant(await response.json());
}

/** models.yml with this provider put in, the other providers as they were */
export function mergeModels(text: string | null, provider: Json, apiKey: string): string {
  const now: unknown = text === null || text.trim() === "" ? {} : load(text);
  if (!isRecord(now)) throw new Error("models.yml 不是一份配置");
  const providers = now["providers"] ?? {};
  if (!isRecord(providers)) throw new Error("models.yml 里的 providers 不是一份配置");
  return dump({ ...now, providers: { ...providers, [PROVIDER]: { ...provider, apiKey } } }, { lineWidth: -1 });
}

/** The settings to write: only those the person has not made. Roles that name this provider are ours to move on. */
export function settingsToWrite(wanted: Json, made: Json): [string, unknown][] {
  const out: [string, unknown][] = [];
  for (const [name, value] of Object.entries(wanted)) {
    const theirs = made[name];
    if (name === "modelRoles") {
      const roles = isRecord(theirs) ? theirs : {};
      const kept = Object.fromEntries(Object.entries(roles).filter(([, model]) => typeof model !== "string" || !model.startsWith(`${PROVIDER}/`)));
      out.push([name, { ...(value as Json), ...kept }]);
    } else if (theirs === undefined) out.push([name, value]);
  }
  if (made["startup.setupWizard"] === undefined) out.push(["startup.setupWizard", false]);
  return out;
}

export function versionAtLeast(output: string, floor: readonly number[]): boolean {
  const found = /(\d+)\.(\d+)\.(\d+)/.exec(output);
  if (!found) return false;
  for (const [at, least] of floor.entries()) {
    const have = Number(found[at + 1]);
    if (have !== least) return have > least;
  }
  return true;
}

export interface Ran { code: number | null; out: string }
export interface SetupHost {
  platform: NodeJS.Platform;
  home: string;
  /** the person's login shell */
  shell: string;
  /** the PATH a new terminal of this person has, read afresh: an installer may just have added to it */
  terminalPath(): Promise<string | null>;
  isFile(path: string): boolean;
  /** the folder with OMP's own installers as this build carries them: GitHub's raw files, which omp.sh sends on to, are often out of reach */
  installers: string;
  /** %LOCALAPPDATA%, where OMP installs itself on Windows */
  localAppData: string | null;
  /** `out` is what it printed, both streams; `input` is what it reads, for what no process list may show */
  run(program: string, args: readonly string[], timeoutMs: number, input?: string): Promise<Ran>;
  /** whether anything answers at this address */
  reaches(base: string): Promise<boolean>;
  wait(ms: number): Promise<void>;
}

/** the first OMP on this computer that is new enough */
export async function findOmp(host: SetupHost): Promise<string | null> {
  const windows = host.platform === "win32";
  const dirs = [...(windows && host.localAppData ? [join(host.localAppData, "omp")] : []), join(host.home, ".local", "bin"), join(host.home, ".bun", "bin"), ...((await host.terminalPath()) ?? "").split(windows ? ";" : delimiter)];
  for (const dir of new Set(dirs.filter((dir) => isAbsolute(dir)))) {
    const omp = join(dir, windows ? "omp.exe" : "omp");
    if (!host.isFile(omp)) continue;
    const { code, out } = await host.run(omp, ["--version"], 30_000);
    if (code === 0 && versionAtLeast(out, MIN_OMP)) return omp;
  }
  return null;
}

export async function installOmp(host: SetupHost): Promise<string> {
  const minutes = 30 * 60_000;
  const { code, out } = host.platform === "win32"
    ? await host.run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", join(host.installers, "install.ps1")], minutes)
    : await host.run("/bin/sh", [join(host.installers, "install.sh"), "--binary"], minutes);
  const omp = await findOmp(host);
  if (omp === null) throw new Error(`OMP 没有装上${code === 0 ? "" : `（退出码 ${code ?? "无"}）`}。\n${out.trim().split("\n").slice(-12).join("\n")}`);
  return omp;
}

/** A new Mac's terminals do not look in ~/.local/bin, where omp and ph-cli go: the marked profile line that Settings adds for `ovis`. */
export async function putOnPath(host: SetupHost): Promise<void> {
  if (host.platform === "win32") return;
  const path = (await host.terminalPath()) ?? "";
  if (!path.split(delimiter).includes(join(host.home, ".local", "bin"))) addToProfile(profileOf(host.home, host.shell));
}

const stamp = (now = new Date()): string => now.toISOString().replace(/\D/g, "").slice(0, 14);
function backup(path: string): void {
  if (!existsSync(path)) return;
  const copy = `${path}.bak-${stamp()}`;
  copyFileSync(path, copy);
  chmodSync(copy, 0o600);
}

async function ompConfig(host: SetupHost, omp: string) {
  const ask = async (args: string[], what: string): Promise<string> => {
    const { code, out } = await host.run(omp, args, 60_000);
    if (code !== 0) throw new Error(`${what}\n${out.trim().split("\n").slice(-8).join("\n")}`);
    return out;
  };
  const dir = (await ask(["config", "path"], "读不到 OMP 的配置目录。")).trim().split("\n").at(-1)!.trim();
  if (!isAbsolute(dir)) throw new Error("读不到 OMP 的配置目录。");
  mkdirSync(dir, { recursive: true });
  const made: Json = {};
  const listed: unknown = JSON.parse(await ask(["config", "list", "--scope=global", "--json"], "读不到 OMP 现有的设置。"));
  if (isRecord(listed)) for (const [name, entry] of Object.entries(listed)) made[name] = isRecord(entry) ? entry["value"] : entry;
  const set = (name: string, value: unknown) => ask(["config", "set", name, typeof value === "string" ? value : JSON.stringify(value)], `写不进设置 ${name}。`);
  return { dir, made, set };
}

function writeModels(path: string, text: string): void {
  writeFileSync(`${path}.tmp`, text, { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

/** answers OMP's folder */
export async function configureOmp(host: SetupHost, omp: string, grant: Grant): Promise<string> {
  const { dir, made, set } = await ompConfig(host, omp);
  const models = join(dir, "models.yml");
  // merged before anything is written: a file that cannot be read as YAML stops here, untouched
  const merged = mergeModels(existsSync(models) ? readFileSync(models, "utf8") : null, grant.provider, grant.apiKey);
  backup(models);
  backup(join(dir, "config.yml"));
  writeModels(models, merged);
  for (const [name, value] of settingsToWrite(grant.settings, made)) await set(name, value);
  return dir;
}

/** What the last setup wrote here, to tell the person's own changes from it; `pending` is a shorter model list seen once. */
export interface Applied { provider: Json; settings: Json; available: string[]; pending?: string[] }
export function readApplied(path: string): Applied | null {
  try {
    const saved: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isRecord(saved) && isRecord(saved["provider"]) && isRecord(saved["settings"]) && Array.isArray(saved["available"]) ? saved as unknown as Applied : null;
  } catch { return null; }
}
export function writeApplied(path: string, { provider, settings, available, pending }: Applied): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify({ provider, settings, available, pending }));
  renameSync(`${path}.tmp`, path);
}

/** `wanted` put in wherever `mine` is still what was written before; what the person changed or took out stays so */
export function mergeOurs(mine: unknown, before: unknown, wanted: unknown): unknown {
  if (isDeepStrictEqual(mine, before)) return wanted;
  if (!isRecord(mine) || !isRecord(wanted)) return mine;
  const was = isRecord(before) ? before : {};
  const out: Json = { ...mine };
  for (const key of new Set([...Object.keys(was), ...Object.keys(wanted)])) {
    const value = mergeOurs(mine[key], was[key], wanted[key]);
    if (value === undefined) delete out[key];
    else out[key] = value;
  }
  return out;
}

/**
 * Keeps OMP on what the ProtoHub offers this person now: new models with their limits, the newest as the default, those
 * gone taken out. Answers whether anything here changed. OMP not set up here, or this provider taken out of it, is left so.
 */
export async function syncOmp(host: SetupHost, omp: string, setup: Setup, statePath: string): Promise<boolean> {
  const before = readApplied(statePath);
  // a model list may be short for a moment while a service behind it restarts: believed when the next check says the same
  if (before?.available.some((model) => !setup.available.includes(model)) && !isDeepStrictEqual(before.pending, setup.available)) {
    writeApplied(statePath, { ...before, pending: setup.available });
    return false;
  }
  const { dir, made, set } = await ompConfig(host, omp);
  const path = join(dir, "models.yml");
  const now: unknown = existsSync(path) ? load(readFileSync(path, "utf8")) : null;
  const providers = isRecord(now) ? now["providers"] : null;
  const mine = isRecord(providers) ? providers[PROVIDER] : null;
  if (!isRecord(mine) || typeof mine["apiKey"] !== "string") return false;
  const provider = mergeOurs(mine, before === null ? null : { ...before.provider, apiKey: mine["apiKey"] }, { ...setup.provider, apiKey: mine["apiKey"] }) as Json;
  let changed = false;
  if (!isDeepStrictEqual(provider, mine)) {
    const { apiKey, ...rest } = provider;
    backup(path);
    writeModels(path, mergeModels(readFileSync(path, "utf8"), rest, String(apiKey)));
    changed = true;
  }
  for (const [name, wanted] of Object.entries(setup.settings)) {
    let value = mergeOurs(made[name], before?.settings[name], wanted);
    // a role on a model that is gone does not answer, whoever chose it
    if (name === "modelRoles" && isRecord(value)) {
      const gone = (model: unknown) => typeof model === "string" && model.startsWith(`${PROVIDER}/`) && !setup.available.some((id) => model === `${PROVIDER}/${id}` || model.startsWith(`${PROVIDER}/${id}:`));
      value = Object.fromEntries(Object.entries(value).map(([role, model]) => [role, gone(model) ? (wanted as Json)[role] ?? (wanted as Json)["default"] : model]));
    }
    if (value === undefined || isDeepStrictEqual(value, made[name])) continue;
    await set(name, value);
    changed = true;
  }
  // OMP keeps the list it once read for a day
  if (changed || !isDeepStrictEqual(before?.available, setup.available)) await host.run(omp, ["models", "refresh"], 90_000);
  if (changed || before === null || before.pending !== undefined || !isDeepStrictEqual(before.available, setup.available)) writeApplied(statePath, { provider: setup.provider, settings: setup.settings, available: setup.available });
  return changed;
}

/** The person's config as it is now, from the first of the ProtoHub's addresses that gives one. */
export async function fetchSetup(bases: readonly string[], token: string, get: (url: string, init: RequestInit) => Promise<Response> = fetch): Promise<Setup> {
  let failed: unknown = new Error("no address");
  for (const base of bases) {
    try {
      const response = await get(base + SETUP_PATH, { headers: { authorization: `Bearer ${token}` }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`${base} answered ${response.status}`);
      return readSetup(await response.json());
    } catch (error) { failed = error; }
  }
  throw failed;
}

/**
 * OMP itself reads the config and asks the service for its models: the models the roles name must be among them. The
 * service has one address alone; while nothing answers there, it is asked again for about a minute.
 */
export async function checkOmp(host: SetupHost, omp: string, grant: Grant): Promise<void> {
  let refreshed: Ran, missing: string[];
  for (let left = 4; ; left -= 1) {
    refreshed = await host.run(omp, ["models", "refresh"], 90_000);
    const { out } = await host.run(omp, ["models", PROVIDER, "--json"], 60_000);
    missing = grant.models.filter((model) => !out.includes(`"${model}"`));
    if (missing.length === 0 || await host.reaches(new URL(String(grant.provider["baseUrl"])).origin)) break;
    if (left === 0) throw new Error("配置已经写好，但模型服务暂时连不上。过几分钟点「重试」，不用重新登录。");
    await host.wait(10_000);
  }
  if (missing.length > 0) throw new Error(`连上了，但没有找到模型 ${missing.join("、")}。\n${refreshed.out.trim().split("\n").slice(-8).join("\n")}`);
}

const phCli = (home: string): string => join(home, ".protohub", "bin", "ph-cli");
const phCliConfig = (home: string): string => join(home, ".protohub", "config.json");

/**
 * Whether ph-cli is to be set up for this ProtoHub. One signed in here already stays as it is, and so does one that
 * belongs to another ProtoHub: its token would be lost.
 */
export async function wantsPhCli(host: SetupHost, base: string, fallback: string | null = null): Promise<boolean> {
  if (host.platform === "win32") return false;
  let server: unknown;
  try { server = (JSON.parse(readFileSync(phCliConfig(host.home), "utf8")) as Json)["server"]; } catch { return true; }
  if (typeof server !== "string" || server === "") return true;
  const named = checkedUrl(server);
  if (named === null || (named !== base && named !== fallback)) return false;
  for (const program of [phCli(host.home), join(host.home, ".local", "bin", "ph-cli")]) if (host.isFile(program)) return (await host.run(program, ["auth", "status"], 30_000)).code !== 0;
  return true;
}

/** `from` is the address that answers now; ph-cli keeps the ProtoHub's own, the fast one */
export async function setUpPhCli(host: SetupHost, base: string, from: string, token: string): Promise<void> {
  const last = (out: string) => out.trim().split("\n").slice(-8).join("\n");
  const installed = await host.run("/bin/sh", [join(host.installers, "install-ph-cli.sh"), from], 10 * 60_000);
  if (installed.code !== 0) throw new Error(`ph-cli 没有装上，OMP 已经可以用。\n${last(installed.out)}`);
  const signedIn = await host.run(phCli(host.home), ["auth", "login", "--server", from], 60_000, `${token}\n`);
  if (signedIn.code !== 0) throw new Error(`ph-cli 没有登录上，OMP 已经可以用。\n${last(signedIn.out).replaceAll(token, "***")}`);
  if (from === base) return;
  const path = phCliConfig(host.home);
  const saved: unknown = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(`${path}.tmp`, JSON.stringify({ ...(isRecord(saved) ? saved : {}), server: base }), { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

/** ph-cli links its skill into the agents it knows; OMP reads its own folder */
export function linkPhCliSkill(home: string, ompDir: string): void {
  const skill = join(home, ".protohub", "skills", "ph-cli"), link = join(ompDir, "skills", "ph-cli");
  if (!existsSync(join(skill, "SKILL.md")) || lstatSync(link, { throwIfNoEntry: false })) return;
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(skill, link);
}

/** The session search reads ccs: added after the setup, unwaited, and its failure changes nothing (install-ccs.sh says so itself). */
export async function addSearch(host: SetupHost): Promise<void> {
  if (host.platform !== "win32") await host.run("/bin/sh", [join(host.installers, "install-ccs.sh")], 10 * 60_000).catch(() => null);
}

export const STEPS = ["signIn", "install", "configure", "check", "phCli"] as const;
export type Step = (typeof STEPS)[number];
export interface SetupState { step: Step | null; done: Step[]; error: string | null; username: string; finished: boolean }
export const START: SetupState = { step: null, done: [], error: null, username: "", finished: false };

export interface SetupRun {
  host: SetupHost;
  /** the ProtoHub, and its second address */
  base: string;
  fallback: string | null;
  /** signs in at the first of these, and may turn to the others when that one goes silent */
  signIn(at: [string, ...string[]]): Promise<Grant>;
  /** a grant from an earlier try: a failed install does not ask to sign in again */
  grant: Grant | null;
  onGrant(grant: Grant): void;
  /** where what was written to OMP is kept (Applied) */
  applied: string;
  onState(state: SetupState): void;
}

export async function runSetup({ host, base, fallback, applied, signIn, grant, onGrant, onState }: SetupRun): Promise<boolean> {
  let state: SetupState = START;
  const set = (next: Partial<SetupState>) => { state = { ...state, ...next }; onState(state); };
  const at = async <T>(step: Step, work: () => Promise<T>): Promise<T> => {
    set({ step });
    const value = await work();
    set({ done: [...state.done, step] });
    return value;
  };
  const answering = () => entrances(base, fallback, host.reaches);
  try {
    const got = await at("signIn", async () => grant ?? await signIn(await answering()));
    onGrant(got);
    set({ username: got.username });
    const omp = await at("install", async () => {
      const found = await findOmp(host) ?? await installOmp(host);
      await putOnPath(host);
      return found;
    });
    const dir = await at("configure", async () => {
      const dir = await configureOmp(host, omp, got);
      writeApplied(applied, got);
      return dir;
    });
    await at("check", () => checkOmp(host, omp, got));
    await at("phCli", async () => {
      if (got.phCliToken !== null) await setUpPhCli(host, base, (await answering())[0], got.phCliToken);
      if (host.platform !== "win32") linkPhCliSkill(host.home, dir);
    });
    set({ step: null, finished: true });
    void addSearch(host);
    return true;
  } catch (error) {
    set({ error: (error instanceof Error ? error.message : String(error)).replaceAll(grant?.apiKey ?? "\u0000", "***") });
    return false;
  }
}
