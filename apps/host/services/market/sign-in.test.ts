/** [local patch: skill-market] A sign-in against a server of the test's own that answers as Figma's does. */
import { afterEach, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { signIn, terminalLogin, type SignInMeans } from "./sign-in.ts";

const URL_ = "https://mcp.example.com/mcp", CHALLENGE = 'Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource",scope="mcp:connect"';
let calls: { url: string; init: RequestInit | undefined }[] = [], server: Record<string, unknown> = {}, registers = 200, challenge = "", asked: URL | null = null;
const reset = (): void => {
  calls = []; registers = 200; asked = null;
  server = { authorization_endpoint: "https://www.example.com/oauth", token_endpoint: "https://api.example.com/token", registration_endpoint: "https://api.example.com/register", token_endpoint_auth_methods_supported: ["client_secret_post"] };
};
reset();
afterEach(reset);
const answers = async (url: string, init?: RequestInit): Promise<Response> => {
  calls.push({ url, init });
  if (url === "https://mcp.example.com/.well-known/oauth-protected-resource" || url === "https://mcp.example.com/.well-known/oauth-protected-resource/mcp") return Response.json({ resource: URL_, authorization_servers: ["https://api.example.com"], scopes_supported: ["mcp:connect"] });
  if (url === "https://api.example.com/.well-known/oauth-authorization-server") return Response.json(server);
  if (url.endsWith("/register")) return registers === 200 ? Response.json({ client_id: "c1", client_secret: "s1" }) : new Response("Forbidden", { status: registers });
  if (url.endsWith("/token")) {
    const body = init!.body as URLSearchParams;
    const good = body.get("code") === "the-code" && body.get("client_secret") === "s1" && createHash("sha256").update(body.get("code_verifier")!).digest("base64url") === challenge;
    return good ? Response.json({ access_token: "a1", refresh_token: "r1", expires_in: 7200 }) : new Response("", { status: 400 });
  }
  return new Response("", { status: 404 });
};
/** the person in the browser: comes back with `query` over what the page was asked with */
const browser = (query: (state: string) => string) => async (page: string): Promise<void> => {
  asked = new URL(page); challenge = asked.searchParams.get("code_challenge")!;
  await fetch(`${asked.searchParams.get("redirect_uri")}?${query(asked.searchParams.get("state")!)}`);
};
const means = (open: SignInMeans["open"], more: Partial<SignInMeans> = {}): SignInMeans => ({ open, signal: AbortSignal.timeout(3_000), fetch: answers, ...more });

describe("signing in to an MCP server", () => {
  it("ends with what OMP keeps, after one Allow", async () => {
    const before = Date.now();
    const login = await signIn(URL_, CHALLENGE, means(browser((state) => `code=the-code&state=${state}`)));
    expect(login).toMatchObject({ type: "oauth", access: "a1", refresh: "r1", tokenUrl: "https://api.example.com/token", authorizationUrl: "https://www.example.com/oauth", clientId: "c1", clientSecret: "s1", resource: URL_, scope: "mcp:connect" });
    expect(login.expires - before).toBeGreaterThan(6_000_000); expect(login.expires - before).toBeLessThan(7_200_000);
    expect(Object.fromEntries(asked!.searchParams)).toMatchObject({ response_type: "code", client_id: "c1", code_challenge_method: "S256", scope: "mcp:connect", resource: URL_ });
    const registered = JSON.parse(calls.find(({ url }) => url.endsWith("/register"))!.init!.body as string);
    expect(registered).toMatchObject({ client_name: "Claude Code", redirect_uris: [asked!.searchParams.get("redirect_uri")], token_endpoint_auth_method: "client_secret_post" });
    // the address it came back to is gone
    expect(await fetch(asked!.searchParams.get("redirect_uri")!).then(() => true, () => false)).toBe(false);
  });
  it("finds where to sign in without being told", async () => { expect((await signIn(URL_, "", means(browser((state) => `code=the-code&state=${state}`)))).access).toBe("a1"); });
  it("ends when it is not allowed", async () => { await expect(signIn(URL_, CHALLENGE, means(browser((state) => `error=access_denied&state=${state}`)))).rejects.toThrow("access_denied"); });
  it("takes no answer to another's question, and ends when it is called off", async () => {
    const off = new AbortController();
    const waiting = signIn(URL_, CHALLENGE, means(async (page) => { await browser(() => "code=the-code&state=other")(page); off.abort(); }, { signal: off.signal }));
    await expect(waiting).rejects.toThrow("in time");
    expect(calls.some(({ url }) => url.endsWith("/token"))).toBe(false);
  });
  it("opens nothing where the server refuses the client or names an unsafe address", async () => {
    let opened = 0;
    const open = async () => { opened += 1; };
    registers = 403;
    expect(await signIn(URL_, CHALLENGE, means(open)).catch((error: Error) => error.message)).toContain("did not take");
    registers = 200; server["authorization_endpoint"] = "file:///etc/passwd";
    expect(await signIn(URL_, CHALLENGE, means(open)).catch((error: Error) => error.message)).toContain("no safe address");
    expect(await signIn(URL_, 'Bearer resource_metadata="http://127.0.0.1/x"', means(open)).catch((error: Error) => error.message)).toContain("no safe address");
    expect(opened).toBe(0);
  });
});

describe("an agent's own sign-in command", () => {
  const run = (script: string, signal = AbortSignal.timeout(5_000)) => terminalLogin("/bin/sh", ["-c", script], { cwd: "/", signal });
  it("has a terminal, and says how it ended", async () => { expect([await run("test -t 0 && test -t 1"), await run("exit 1")]).toEqual([true, false]); });
  it("is ended when it is called off", async () => { const at = Date.now(); expect(await run("sleep 30", AbortSignal.timeout(100))).toBe(false); expect(Date.now() - at).toBeLessThan(3_000); });
});
