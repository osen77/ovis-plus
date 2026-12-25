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

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** What the build was made for: the ProtoHub to sign in to, and the relay phones come in through with the page they open. */
export interface BuildFor { url: string | null; relay: string | null; relayApp: string | null }

/** `protohub.json` of the build; OVIS_PROTOHUB_URL replaces its ProtoHub while developing */
export function builtFor(resources: string, env: Record<string, string | undefined>): BuildFor {
  let file: unknown = null;
  try { file = JSON.parse(readFileSync(join(resources, PROTOHUB_FILE), "utf8")); } catch { /* a build for no ProtoHub */ }
  const named = (name: string): string | null => isRecord(file) && typeof file[name] === "string" ? file[name] : null;
  const url = env["OVIS_PROTOHUB_URL"]?.trim() || named("url");
  return { url: url ? checkedUrl(url) : null, relay: originOf(named("relay"), "wss:"), relayApp: originOf(named("relayApp"), "https:") };
}

/** the relay's address for the server, in the names it already reads; one the person set stays */
export function relayEnv({ relay, relayApp }: BuildFor, env: Record<string, string | undefined>): Record<string, string> {
  if (relay === null || env["OVIS_RELAY_URL"]) return {};
  return { OVIS_RELAY_URL: relay, ...(relayApp !== null && !env["OVIS_RELAY_APP_URL"] ? { OVIS_RELAY_APP_URL: relayApp } : {}) };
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
 * What a signed-in app shows the ProtoHub to read its update files (UPDATES_PATH): it opens those and nothing else.
 * Kept apart from the choice, so an install that failed after the sign-in still leaves an app that updates.
 */
export const UPDATES_PATH = "/api/connect/ovis/updates";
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

export interface Grant { username: string; apiKey: string; provider: Json; settings: Json; models: string[]; phCliToken: string | null; updateToken: string | null }

/** What the ProtoHub handed over, kept to the names known here; anything unexpected is refused, not passed on to OMP. */
export function readGrant(value: unknown): Grant {
  const bad = (what: string) => new Error(`ProtoHub 返回的配置不对：${what}`);
  if (!isRecord(value)) throw bad("不是对象");
  const { username, apiKey, setup, phCliToken = null, updateToken = null } = value;
  // OMP runs a key that starts with "!" as a command: only plain keys
  if (typeof apiKey !== "string" || !/^[A-Za-z0-9._-]{8,512}$/.test(apiKey)) throw bad("密钥");
  if (phCliToken !== null && (typeof phCliToken !== "string" || !/^fbat_[A-Za-z0-9_-]{8,512}$/.test(phCliToken))) throw bad("ph-cli 令牌");
  if (updateToken !== null && (typeof updateToken !== "string" || !UPDATE_TOKEN.test(updateToken))) throw bad("更新凭据");
  if (!isRecord(setup) || !isRecord(setup["provider"]) || !isRecord(setup["settings"])) throw bad("setup");
  const config = setup["provider"]["config"];
  if (setup["provider"]["id"] !== PROVIDER || !isRecord(config)) throw bad("provider");
  if (typeof config["baseUrl"] !== "string" || checkedUrl(config["baseUrl"]) === null) throw bad("baseUrl");
  const pick = (from: Json, names: readonly string[]): Json => Object.fromEntries(names.filter((name) => from[name] !== undefined).map((name) => [name, from[name]]));
  const settings = pick(setup["settings"], SETTINGS);
  const roles = settings["modelRoles"];
  if (!isRecord(roles) || !Object.values(roles).every((model) => typeof model === "string" && model.startsWith(`${PROVIDER}/`))) throw bad("modelRoles");
  return {
    username: typeof username === "string" ? username : "",
    apiKey,
    provider: pick(config, PROVIDER_KEYS),
    settings,
    models: [...new Set(Object.values(roles) as string[])].map((model) => model.slice(PROVIDER.length + 1)),
    phCliToken,
    updateToken,
  };
}

export async function redeem(base: string, code: string, redirectUri: string, verifier: string, phCli: boolean, get: typeof fetch = fetch): Promise<Grant> {
  const response = await get(`${base}/api/connect/ovis/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, redirect_uri: redirectUri, code_verifier: verifier, ph_cli: phCli }),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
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

/** answers OMP's folder */
export async function configureOmp(host: SetupHost, omp: string, grant: Grant): Promise<string> {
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

  const models = join(dir, "models.yml");
  // merged before anything is written: a file that cannot be read as YAML stops here, untouched
  const merged = mergeModels(existsSync(models) ? readFileSync(models, "utf8") : null, grant.provider, grant.apiKey);
  backup(models);
  backup(join(dir, "config.yml"));
  writeFileSync(`${models}.tmp`, merged, { mode: 0o600 });
  renameSync(`${models}.tmp`, models);
  for (const [name, value] of settingsToWrite(grant.settings, made)) {
    await ask(["config", "set", name, typeof value === "string" ? value : JSON.stringify(value)], `写不进设置 ${name}。`);
  }
  return dir;
}

/** OMP itself reads the config and asks the service for its models: the models the roles name must be among them. */
export async function checkOmp(host: SetupHost, omp: string, grant: Grant): Promise<void> {
  const refreshed = await host.run(omp, ["models", "refresh"], 90_000);
  const { out } = await host.run(omp, ["models", PROVIDER, "--json"], 60_000);
  const missing = grant.models.filter((model) => !out.includes(`"${model}"`));
  if (missing.length > 0) throw new Error(`连上了，但没有找到模型 ${missing.join("、")}。\n${refreshed.out.trim().split("\n").slice(-8).join("\n")}`);
}

const phCli = (home: string): string => join(home, ".protohub", "bin", "ph-cli");

/**
 * Whether ph-cli is to be set up for this ProtoHub. One signed in here already stays as it is, and so does one that
 * belongs to another ProtoHub: its token would be lost.
 */
export async function wantsPhCli(host: SetupHost, base: string): Promise<boolean> {
  if (host.platform === "win32") return false;
  let server: unknown;
  try { server = (JSON.parse(readFileSync(join(host.home, ".protohub", "config.json"), "utf8")) as Json)["server"]; } catch { return true; }
  if (typeof server !== "string" || server === "") return true;
  if (checkedUrl(server) !== base) return false;
  for (const program of [phCli(host.home), join(host.home, ".local", "bin", "ph-cli")]) if (host.isFile(program)) return (await host.run(program, ["auth", "status"], 30_000)).code !== 0;
  return true;
}

export async function setUpPhCli(host: SetupHost, base: string, token: string): Promise<void> {
  const last = (out: string) => out.trim().split("\n").slice(-8).join("\n");
  const installed = await host.run("/bin/sh", [join(host.installers, "install-ph-cli.sh"), base], 10 * 60_000);
  if (installed.code !== 0) throw new Error(`ph-cli 没有装上，OMP 已经可以用。\n${last(installed.out)}`);
  const signedIn = await host.run(phCli(host.home), ["auth", "login", "--server", base], 60_000, `${token}\n`);
  if (signedIn.code !== 0) throw new Error(`ph-cli 没有登录上，OMP 已经可以用。\n${last(signedIn.out).replaceAll(token, "***")}`);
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
  /** the ProtoHub */
  base: string;
  signIn(): Promise<Grant>;
  /** a grant from an earlier try: a failed install does not ask to sign in again */
  grant: Grant | null;
  onGrant(grant: Grant): void;
  onState(state: SetupState): void;
}

export async function runSetup({ host, base, signIn, grant, onGrant, onState }: SetupRun): Promise<boolean> {
  let state: SetupState = START;
  const set = (next: Partial<SetupState>) => { state = { ...state, ...next }; onState(state); };
  const at = async <T>(step: Step, work: () => Promise<T>): Promise<T> => {
    set({ step });
    const value = await work();
    set({ done: [...state.done, step] });
    return value;
  };
  try {
    const got = await at("signIn", async () => grant ?? await signIn());
    onGrant(got);
    set({ username: got.username });
    const omp = await at("install", async () => {
      const found = await findOmp(host) ?? await installOmp(host);
      await putOnPath(host);
      return found;
    });
    const dir = await at("configure", () => configureOmp(host, omp, got));
    await at("check", () => checkOmp(host, omp, got));
    await at("phCli", async () => {
      if (got.phCliToken !== null) await setUpPhCli(host, base, got.phCliToken);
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
