/**
 * 自建中继：一个进程开两个端口，一个是 Ovis 中继，一个是手机打开的 Ovis 页面（dist-shell）。
 *   bun local-patches/relay-host/serve.ts --shell <dist-shell 目录> [--port 8788] [--relay-port 8787] [-- 中继自己的参数]
 * 只听 127.0.0.1。外面的 HTTPS 反代用同一个域名：/v1/ws 和 /health 转给中继，其余转给页面。
 *中继只转发端到端加密的内容，不落盘。
 * 页面的地址重写和响应头照 dist-shell 里的 _redirects、_headers 来，规则由 Ovis 的构建生成，这里不另写一份。
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, normalize, resolve } from "node:path";
import { memoryLimiters, relayLimitsFromArgs, relayTrustedProxiesFromArgs } from "../../apps/relay/bun-limits.ts";
import { startBunRelay } from "../../apps/relay/bun.ts";

export interface Redirect { from: RegExp; to: string; status: number }
export interface HeaderRule { path: RegExp; set: [string, string][]; drop: string[] }

/** `*` 任意一段，`:name` 一节路径；`to` 里可以引用 */
function pattern(path: string): RegExp {
  const source = path.split(/(\*|:[A-Za-z]\w*)/).map((part) => part === "*" ? "(?<splat>.*)" : part.startsWith(":") ? `(?<${part.slice(1)}>[^/]+)` : part.replace(/[.+?^${}()|[\]\\~]/g, "\\$&")).join("");
  return new RegExp(`^${source}$`);
}

export function parseRedirects(text: string): Redirect[] {
  return text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#")).map((line) => {
    const [from, to, status] = line.split(/\s+/);
    if (!from || !to) throw new Error(`_redirects: ${line}`);
    return { from: pattern(from), to, status: Number(status ?? 302) };
  });
}

export function parseHeaders(text: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    if (!/^\s/.test(line)) { rules.push({ path: pattern(line.trim()), set: [], drop: [] }); continue; }
    const rule = rules.at(-1);
    if (!rule) throw new Error(`_headers: ${line}`);
    const body = line.trim();
    if (body.startsWith("!")) rule.drop.push(body.slice(1).trim());
    else rule.set.push([body.slice(0, body.indexOf(":")).trim(), body.slice(body.indexOf(":") + 1).trim()]);
  }
  return rules;
}

export function headersFor(rules: readonly HeaderRule[], path: string): Headers {
  const headers = new Headers({ "x-content-type-options": "nosniff" });
  for (const rule of rules) {
    if (!rule.path.test(path)) continue;
    for (const name of rule.drop) headers.delete(name);
    for (const [name, value] of rule.set) headers.set(name, value);
  }
  return headers;
}

export function shellHandler(folder: string): (request: Request) => Response {
  const root = resolve(folder);
  const redirects = parseRedirects(readFileSync(join(root, "_redirects"), "utf8"));
  const rules = parseHeaders(readFileSync(join(root, "_headers"), "utf8"));
  const file = (path: string): string | null => {
    if (path === "/_headers" || path === "/_redirects") return null;
    // 没有扩展名的地址是页面：/render 就是 render.html
    for (const name of path.endsWith("/") ? [`${path}index.html`] : [path, `${path}.html`]) {
      const at = join(root, normalize(name));
      if (at.startsWith(`${root}/`) && existsSync(at) && statSync(at).isFile()) return at;
    }
    return null;
  };
  return (request) => {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    let path: string;
    try { path = decodeURIComponent(url.pathname); } catch { return new Response("Bad Request", { status: 400 }); }
    if (path.includes("\0")) return new Response("Bad Request", { status: 400 });
    const headers = headersFor(rules, path);
    let at = file(path);
    if (at === null) {
      for (const { from, to, status } of redirects) {
        const found = from.exec(path);
        if (!found) continue;
        const target = to.replace(/:([A-Za-z]\w*)/g, (_, name: string) => found.groups?.[name] ?? "");
        if (status !== 200) return new Response(null, { status, headers: { location: `${target}${url.search}` } });
        at = file(target);
        break;
      }
    }
    return at === null ? new Response("Not Found", { status: 404, headers }) : new Response(Bun.file(at), { headers });
  };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const cut = argv.indexOf("--");
  const own = cut < 0 ? argv : argv.slice(0, cut);
  const relayArgs = cut < 0 ? [] : argv.slice(cut + 1);
  const option = (name: string, fallback: string): string => { const at = own.indexOf(`--${name}`); return at < 0 ? fallback : own[at + 1] ?? fallback; };
  const relayPort = Number(option("relay-port", "8787"));
  const limits = relayLimitsFromArgs(relayArgs, process.env);
  startBunRelay({ port: relayPort, hostname: "127.0.0.1", limits, limiters: memoryLimiters(limits), trustedProxies: relayTrustedProxiesFromArgs(relayArgs, process.env) });
  const shell = Bun.serve({ port: Number(option("port", "8788")), hostname: "127.0.0.1", fetch: shellHandler(option("shell", "dist-shell")) });
  console.log(`relay 127.0.0.1:${relayPort}, app 127.0.0.1:${shell.port}`);
}
