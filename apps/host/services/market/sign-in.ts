/**
 * [local patch: skill-market] Signing in to an MCP server that asks for it, such as Figma's: a page in this PC's browser
 * and one Allow. Claude Code and Codex each have a command for it, which opens the browser and keeps what it gets. OMP
 * signs in only from inside a chat, so its sign-in is made here and handed over by `omp auth import`, in the form OMP's
 * own leaves, and OMP renews it from then on.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Run } from "./mcp.ts";

/** Figma registers only clients it lists, by name; this is the one ProtoHub's own Figma sign-in goes by (http/figma_oauth.go). */
const CLIENT_NAME = "Claude Code";
/** within what the request that waits for it is held open (market-routes.ts) */
export const SIGN_IN_MS = 220_000;

/** The server answered that it wants a sign-in; `challenge` is what it said of where. */
export class McpWantsSignIn extends Error { constructor(readonly challenge: string) { super("it wants a sign-in"); } }
export class NotSignedIn extends Error {}

export interface OAuthLogin { type: "oauth"; access: string; refresh: string; expires: number; tokenUrl: string; authorizationUrl: string; clientId: string; clientSecret?: string; resource: string; scope?: string }
export interface SignInMeans { open: (url: string) => Promise<unknown>; signal: AbortSignal; fetch?: (url: string, init?: RequestInit) => Promise<Response> }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => typeof value === "string" ? value : "";
const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const secure = (value: unknown): string => {
  try { if (new URL(text(value)).protocol === "https:") return text(value); } catch { /* no address */ }
  throw new NotSignedIn("the server names no safe address to sign in at");
};
/** `https://a/b` → `https://a/.well-known/<name>/b`, as RFC 8414 and RFC 9728 have it */
const wellKnown = (at: string, name: string): string => { const { origin, pathname } = new URL(at); return `${origin}/.well-known/${name}${pathname === "/" ? "" : pathname}`; };

/** Signs in to the server at `url` in the browser `open` opens, and answers with what OMP keeps of it. */
export async function signIn(url: string, challenge: string, { open, signal, fetch: ask = fetch }: SignInMeans): Promise<OAuthLogin> {
  const read = async (at: string, init: RequestInit = {}): Promise<Record<string, unknown> | null> => {
    const answer = await ask(at, { ...init, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
    const body: unknown = answer.ok ? await answer.json().catch(() => null) : null;
    return isRecord(body) ? body : null;
  };
  const named = /resource_metadata="([^"]+)"/.exec(challenge)?.[1];
  const resource = await read(named === undefined ? wellKnown(url, "oauth-protected-resource") : secure(named));
  const issuer = secure(list(resource?.["authorization_servers"])[0] ?? new URL(url).origin);
  const server = await read(wellKnown(issuer, "oauth-authorization-server")) ?? await read(wellKnown(issuer, "openid-configuration"));
  const authorizationUrl = secure(server?.["authorization_endpoint"]), tokenUrl = secure(server?.["token_endpoint"]), register = secure(server?.["registration_endpoint"]);

  const state = randomBytes(24).toString("base64url"), verifier = randomBytes(48).toString("base64url");
  const came = Promise.withResolvers<string>();
  came.promise.catch(() => undefined);
  const stop = (): void => came.reject(new NotSignedIn("nobody allowed it in time"));
  signal.addEventListener("abort", stop, { once: true });
  const back = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
    const at = new URL(request.url), zh = /^zh/i.test(request.headers.get("accept-language") ?? "");
    if (at.pathname !== "/callback" || at.searchParams.get("state") !== state) return new Response("", { status: 404 });
    const code = at.searchParams.get("code");
    if (code) came.resolve(code); else came.reject(new NotSignedIn(text(at.searchParams.get("error")) || "it was not allowed"));
    const said = code ? zh ? "授权好了，可以关掉这个页面，回到 Ovis。" : "Allowed. You can close this page and go back to Ovis." : zh ? "没有授权。可以关掉这个页面。" : "Not allowed. You can close this page.";
    return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Ovis</title><body style="font:16px system-ui;display:grid;place-items:center;height:90vh;margin:0;color-scheme:light dark">${said}`,
      { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", connection: "close" } });
  } });
  try {
    signal.throwIfAborted();
    const redirect = `http://127.0.0.1:${back.port}/callback`, inBody = list(server?.["token_endpoint_auth_methods_supported"]).includes("client_secret_post");
    const client = await read(register, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({
      client_name: CLIENT_NAME, redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: inBody ? "client_secret_post" : "none",
    }) });
    const clientId = text(client?.["client_id"]), clientSecret = text(client?.["client_secret"]);
    if (clientId === "") throw new NotSignedIn("the server did not take this client");
    const scope = list(resource?.["scopes_supported"]).join(" "), what = text(resource?.["resource"]) || url;
    const page = new URL(authorizationUrl);
    for (const [name, value] of Object.entries({ response_type: "code", client_id: clientId, redirect_uri: redirect, state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource: what, ...(scope === "" ? {} : { scope }) })) page.searchParams.set(name, value);
    await open(page.href);
    const code = await came.promise;
    const got = await read(tokenUrl, { method: "POST", headers: { accept: "application/json" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id: clientId, code_verifier: verifier, resource: what, ...(clientSecret === "" ? {} : { client_secret: clientSecret }) }) });
    const access = text(got?.["access_token"]);
    if (access === "") throw new NotSignedIn("the server gave no token");
    const seconds = Number(got?.["expires_in"] ?? 3600);
    return { type: "oauth", access, refresh: text(got?.["refresh_token"]), expires: Date.now() + (seconds - Math.min(300, seconds / 10)) * 1000, tokenUrl, authorizationUrl, clientId, ...(clientSecret === "" ? {} : { clientSecret }), resource: what, ...(scope === "" ? {} : { scope }) };
  } catch (error) {
    throw error instanceof NotSignedIn ? error : new NotSignedIn(error instanceof Error ? error.message : String(error));
  } finally {
    signal.removeEventListener("abort", stop);
    // the page that says so may still be on its way
    void back.stop();
  }
}

/** the name OMP keeps a server's sign-in under (its mcpOAuthCredentialId) */
const kept = (url: string): string => `mcp_oauth:profile:default:${url}`;
/** An OMP without the command would take its words for a message to a model, so its help is asked first. */
export const ompTakesLogins = async (omp: string, run: Run): Promise<boolean> => (await run(omp, ["auth", "--help"])).stdout.includes("auth import");
export async function dropOmpLogin(omp: string, run: Run, url: string): Promise<void> {
  if (await ompTakesLogins(omp, run)) await run(omp, ["auth-broker", "logout", kept(url)]);
}
export async function giveOmpLogin(omp: string, run: Run, url: string, login: OAuthLogin): Promise<void> {
  // it would keep an older one beside it, and use that
  await dropOmpLogin(omp, run, url);
  const { exitCode } = await run(omp, ["auth", "import", "-"], { stdin: JSON.stringify({ version: 1, credentials: [{ provider: kept(url), credential: login }] }) });
  if (exitCode !== 0) throw new Error("omp auth import did not take the sign-in");
}

/** Runs an agent's own sign-in command to its end, in a terminal, which Claude Code's asks for. Whether it signed in. */
export async function terminalLogin(program: string, args: readonly string[], { cwd, path, signal }: { cwd: string; path?: string | undefined; signal: AbortSignal }): Promise<boolean> {
  const env = { ...process.env, TERM: "xterm-256color", ...(path === undefined ? {} : { PATH: path }) };
  const child = Bun.spawn([program, ...args], { cwd, env, ...(process.platform === "win32" ? { stdin: "ignore", stdout: "ignore", stderr: "ignore" } : { terminal: { cols: 120, rows: 30, data: () => undefined } }) });
  const stop = (): void => { child.kill("SIGKILL"); };
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try { return await child.exited === 0 && !signal.aborted; }
  finally { signal.removeEventListener("abort", stop); child.terminal?.close(); }
}
