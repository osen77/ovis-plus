import { afterEach, beforeEach, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error no types (protohub.ts)
import * as yaml from "js-yaml";
import { authorizeUrl, builtFor, checkedUrl, findOmp, mergeModels, pkce, PROTOHUB_FILE, readChoice, readGrant, readUpdateToken, relayEnv, runSetup, settingsToWrite, versionAtLeast, wantsPhCli, writeChoice, writeUpdateToken, type Ran, type SetupHost, type SetupState } from "./protohub.ts";

const load = (yaml as { load(text: string): any }).load;
let home = "";
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "ovis-protohub-")); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

const answer = (over: Record<string, unknown> = {}) => ({
  username: "evan",
  apiKey: "sk-test-12345678",
  setup: {
    provider: { id: "toolpai", config: { baseUrl: "https://api.example:18443", api: "anthropic-messages", auth: "apiKey" } },
    settings: { modelRoles: { default: "toolpai/claude-sonnet-5-6", slow: "toolpai/claude-opus-5-6" }, hideThinkingBlock: true, "providers.cacheRetention": "long" },
  },
  ...over,
});

it("takes the ProtoHub from the build, and none from a build that names none or a wrong address", () => {
  expect(builtFor(home, {})).toEqual({ url: null, relay: null, relayApp: null });
  writeFileSync(join(home, PROTOHUB_FILE), JSON.stringify({ url: "https://hub.example:18443/" }));
  expect(builtFor(home, {}).url).toBe("https://hub.example:18443");
  expect(checkedUrl("http://hub.example")).toBeNull();
  expect(checkedUrl("http://127.0.0.1:8180")).toBe("http://127.0.0.1:8180");
  expect(checkedUrl("https://user:pw@hub.example")).toBeNull();
});

it("names the build's relay to the server, and leaves one the person chose", () => {
  writeFileSync(join(home, PROTOHUB_FILE), JSON.stringify({ relay: "wss://relay.example:18443", relayApp: "https://app.example:18443" }));
  const built = builtFor(home, {});
  expect(relayEnv(built, {})).toEqual({ OVIS_RELAY_URL: "wss://relay.example:18443", OVIS_RELAY_APP_URL: "https://app.example:18443" });
  expect(relayEnv(built, { OVIS_RELAY_URL: "wss://mine.example" })).toEqual({});
  writeFileSync(join(home, PROTOHUB_FILE), JSON.stringify({ relay: "ws://relay.example", relayApp: "https://app.example/path" }));
  expect(relayEnv(builtFor(home, {}), {})).toEqual({});
});

it("asks with a challenge that only its verifier answers", () => {
  const secrets = pkce();
  const url = new URL(authorizeUrl("https://hub.example", "http://127.0.0.1:5000/callback", secrets));
  expect(url.pathname).toBe("/connect/ovis");
  expect(url.searchParams.get("code_challenge")).toBe(createHash("sha256").update(secrets.verifier).digest("base64url"));
  expect(url.href).not.toContain(secrets.verifier);
});

it("refuses a grant that could make OMP run something, and drops names it does not know", () => {
  expect(() => readGrant(answer({ apiKey: "!rm -rf ~" }))).toThrow("密钥");
  const other = answer();
  (other.setup.settings.modelRoles as Record<string, string>)["default"] = "elsewhere/model";
  expect(() => readGrant(other)).toThrow("modelRoles");
  const extra = answer();
  Object.assign(extra.setup.settings, { "shell.path": "/tmp/evil" });
  Object.assign(extra.setup.provider.config, { headers: { "x-run": "!evil" } });
  const grant = readGrant(extra);
  expect(Object.keys(grant.settings)).not.toContain("shell.path");
  expect(Object.keys(grant.provider)).not.toContain("headers");
  expect(grant.models).toEqual(["claude-sonnet-5-6", "claude-opus-5-6"]);
});

it("puts its provider beside the person's own, and stops at a file it cannot read", () => {
  const merged = load(mergeModels("providers:\n  mine:\n    apiKey: x\nother: 1\n", { baseUrl: "https://a.example" }, "sk-new-000")) as Record<string, any>;
  expect(merged).toEqual({ other: 1, providers: { mine: { apiKey: "x" }, toolpai: { baseUrl: "https://a.example", apiKey: "sk-new-000" } } });
  expect(() => mergeModels("providers: [", {}, "k")).toThrow();
  expect(() => mergeModels("- a\n", {}, "k")).toThrow();
});

it("leaves the settings the person made, and moves on only the roles that name this provider", () => {
  const wanted = { hideThinkingBlock: true, "providers.cacheRetention": "long", modelRoles: { default: "toolpai/new", slow: "toolpai/slow" } };
  const written = Object.fromEntries(settingsToWrite(wanted, { hideThinkingBlock: false, modelRoles: { default: "mine/model", slow: "toolpai/old" } }));
  expect(written).toEqual({ "providers.cacheRetention": "long", modelRoles: { default: "mine/model", slow: "toolpai/slow" }, "startup.setupWizard": false });
});

it("keeps the update sign-in for this person alone, and takes nothing that is not one", () => {
  const token = `ovu_37_${"a".repeat(64)}`;
  expect(readGrant(answer()).updateToken).toBeNull();
  expect(readGrant(answer({ updateToken: token })).updateToken).toBe(token);
  expect(() => readGrant(answer({ updateToken: `${token}\r\nx-other: 1` }))).toThrow("更新凭据");
  const path = join(home, "state", "update-token");
  expect(readUpdateToken(path)).toBeNull();
  writeUpdateToken(path, token);
  expect(readUpdateToken(path)).toBe(token);
  if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
  writeFileSync(path, "fbat_something");
  expect(readUpdateToken(path)).toBeNull();
});

it("compares versions by number", () => {
  expect(versionAtLeast("omp/19.10.0", [19, 3, 0])).toBe(true);
  expect(versionAtLeast("omp/19.2.9", [19, 3, 0])).toBe(false);
  expect(versionAtLeast("nothing", [19, 3, 0])).toBe(false);
});

it("remembers that it was done or skipped", () => {
  const path = join(home, "state", "choice.json");
  expect(readChoice(path)).toBeNull();
  writeChoice(path, "skipped");
  expect(readChoice(path)).toBe("skipped");
});

/** an OMP on this computer that keeps its settings in memory */
function host(options: { installed?: boolean; installs?: boolean; models?: string[]; phCliSignsIn?: boolean } = {}) {
  let installed = options.installed ?? false;
  const omp = join(home, ".local", "bin", "omp");
  const dir = join(home, ".omp", "agent");
  const set: Record<string, string> = {};
  const ran: string[] = [];
  const typed: string[] = [];
  const it: SetupHost = {
    platform: "darwin", home, shell: "/bin/zsh", installers: "/app/omp", localAppData: null, terminalPath: async () => "/usr/bin:relative", isFile: (path) => installed && path === omp,
    run: async (program, args, _timeout, input): Promise<Ran> => {
      ran.push([program, ...args].join(" "));
      if (input !== undefined) typed.push(input);
      if (args[0] === "/app/omp/install-ph-cli.sh") {
        mkdirSync(join(home, ".protohub", "skills", "ph-cli"), { recursive: true });
        writeFileSync(join(home, ".protohub", "skills", "ph-cli", "SKILL.md"), "x");
        return { code: 0, out: "" };
      }
      if (args[0] === "auth") return { code: options.phCliSignsIn === false ? 1 : 0, out: `no: ${input ?? ""}` };
      if (args[0] === "/app/omp/install-ccs.sh") throw new Error("no ccs for this computer");
      if (program === "/bin/sh") { installed = options.installs ?? true; return { code: installed ? 0 : 1, out: installed ? "" : "curl: (6) no host" }; }
      if (args[0] === "--version") return { code: 0, out: "omp/19.8.14" };
      if (args[1] === "path") return { code: 0, out: `${dir}\n` };
      if (args[1] === "list") return { code: 0, out: "{}" };
      if (args[1] === "set") { set[args[2]!] = args[3]!; return { code: 0, out: "" }; }
      if (args[0] === "models") return { code: 0, out: JSON.stringify({ models: (options.models ?? ["claude-sonnet-5-6", "claude-opus-5-6"]).map((id) => ({ id })) }) };
      return { code: 1, out: "?" };
    },
  };
  return { it, set, ran, dir, typed };
}
const run = (from: ReturnType<typeof host>, signIn = async () => readGrant(answer()), grant: ReturnType<typeof readGrant> | null = null) => {
  const states: SetupState[] = [];
  const grants: unknown[] = [];
  return { states, grants, finished: runSetup({ host: from.it, base: "https://hub.example", signIn, grant, onGrant: (got) => grants.push(got), onState: (state) => states.push(state) }) };
};

it("goes from nothing to a checked setup, with the key readable by this person only", async () => {
  const here = host();
  const { states, finished } = run(here);
  expect(await finished).toBe(true);
  expect(states.at(-1)).toMatchObject({ done: ["signIn", "install", "configure", "check", "phCli"], finished: true, username: "evan", error: null });
  const file = join(here.dir, "models.yml");
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect((load(readFileSync(file, "utf8")) as any).providers.toolpai.apiKey).toBe("sk-test-12345678");
  expect(readFileSync(join(home, ".zprofile"), "utf8")).toContain("/.local/bin:$PATH");
  expect(JSON.parse(here.set["modelRoles"]!).default).toBe("toolpai/claude-sonnet-5-6");
  // what the session search reads comes last, and failing changes nothing
  expect(here.ran.at(-1)).toBe("/bin/sh /app/omp/install-ccs.sh");
  // no program is handed the key: a process list shows arguments to everyone
  expect(here.ran.join("\n")).not.toContain("sk-test");
  expect(JSON.stringify(states)).not.toContain("sk-test");
});

it("keeps a copy of what was there before", async () => {
  const here = host({ installed: true });
  mkdirSync(here.dir, { recursive: true });
  writeFileSync(join(here.dir, "models.yml"), "providers:\n  mine:\n    apiKey: x\n");
  expect(await run(here).finished).toBe(true);
  const copy = readdirSync(here.dir).find((name) => name.startsWith("models.yml.bak-"))!;
  expect(readFileSync(join(here.dir, copy), "utf8")).toContain("mine");
  expect(here.ran.some((line) => line.includes("install.sh"))).toBe(false);
});

it("stops at the step that failed with its words, and a retry does not sign in again", async () => {
  const failing = run(host({ installs: false }));
  expect(await failing.finished).toBe(false);
  expect(failing.states.at(-1)).toMatchObject({ step: "install", done: ["signIn"] });
  expect(failing.states.at(-1)!.error).toContain("curl: (6) no host");
  let asked = 0;
  const again = run(host(), async () => { asked += 1; return readGrant(answer()); }, failing.grants[0] as ReturnType<typeof readGrant>);
  expect(await again.finished).toBe(true);
  expect(asked).toBe(0);
});

it("does not call it done while a model the roles name is missing", async () => {
  const here = run(host({ models: ["claude-sonnet-5-6"] }));
  expect(await here.finished).toBe(false);
  expect(here.states.at(-1)).toMatchObject({ step: "check" });
  expect(here.states.at(-1)!.error).toContain("claude-opus-5-6");
});

it("finds no OMP in a folder named relative to where it runs", async () => {
  expect(await findOmp(host().it)).toBeNull();
});

const TOKEN = "fbat_test-token-1234567890";
it("sets ph-cli up with a token only its input carries, and shows OMP its skill", async () => {
  const here = host();
  expect(await run(here, async () => readGrant(answer({ phCliToken: TOKEN }))).finished).toBe(true);
  expect(here.ran).toContain("/bin/sh /app/omp/install-ph-cli.sh https://hub.example");
  expect(here.ran).toContain(`${join(home, ".protohub", "bin", "ph-cli")} auth login --server https://hub.example`);
  expect(here.typed).toEqual([`${TOKEN}\n`]);
  expect(here.ran.join("\n")).not.toContain(TOKEN);
  expect(readFileSync(join(here.dir, "skills", "ph-cli", "SKILL.md"), "utf8")).toBe("x");
  // once more: the link is there
  expect(await run(here, async () => readGrant(answer({ phCliToken: TOKEN }))).finished).toBe(true);
  expect(() => readGrant(answer({ phCliToken: "fbat_ok-12345678 --x" }))).toThrow("ph-cli 令牌");
});

it("says that OMP works when ph-cli did not sign in, without the token", async () => {
  const here = run(host({ phCliSignsIn: false }), async () => readGrant(answer({ phCliToken: TOKEN })));
  expect(await here.finished).toBe(false);
  expect(here.states.at(-1)).toMatchObject({ step: "phCli", done: ["signIn", "install", "configure", "check"] });
  expect(here.states.at(-1)!.error).toContain("OMP 已经可以用");
  expect(JSON.stringify(here.states)).not.toContain(TOKEN);
});

it("leaves a ph-cli that is signed in here, or that belongs to another ProtoHub", async () => {
  const wants = (options = {}) => wantsPhCli({ ...host(options).it, isFile: () => true }, "https://hub.example");
  const server = (url: string) => { mkdirSync(join(home, ".protohub"), { recursive: true }); writeFileSync(join(home, ".protohub", "config.json"), JSON.stringify({ server: url })); };
  expect(await wants()).toBe(true);
  server("https://other.example");
  expect(await wants({ phCliSignsIn: false })).toBe(false);
  server("https://hub.example/");
  expect(await wants()).toBe(false);
  expect(await wants({ phCliSignsIn: false })).toBe(true);
  expect(await wantsPhCli({ ...host().it, platform: "win32" }, "https://hub.example")).toBe(false);
});
