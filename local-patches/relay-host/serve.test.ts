import { afterAll, beforeAll, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shellHandler } from "./serve.ts";

let root = "";
let get: (path: string, method?: string) => Response;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "ovis-shell-"));
  const shell = join(root, "shell");
  mkdirSync(join(shell, "assets"), { recursive: true });
  for (const [name, text] of Object.entries({ "index.html": "app", "render.html": "render", "sw.js": "sw", "manifest.webmanifest": "{}", "assets/a.js": "a" })) writeFileSync(join(shell, name), text);
  writeFileSync(join(root, "secret"), "secret");
  writeFileSync(join(shell, "_redirects"), "# x\n/s/:id /s/:id/ 301\n/s/:id/sw.js /sw.js 200\n/s/:id/~render /render 200\n/s/* /index.html 200\n");
  writeFileSync(join(shell, "_headers"), "/*\n  Content-Security-Policy: default-src 'self'; connect-src wss: https://a.example\n\n/s/:id/~render\n  ! Content-Security-Policy\n  Content-Security-Policy: sandbox\n\n/assets/*\n  Cache-Control: immutable\n");
  const handler = shellHandler(shell);
  get = (path, method = "GET") => handler(new Request(`http://127.0.0.1${path}`, { method }));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

it("serves each PC's scope from the one app, with its own service worker", async () => {
  expect(get("/s/abc?x=1").headers.get("location")).toBe("/s/abc/?x=1");
  expect(await get("/s/abc/").text()).toBe("app");
  expect(await get("/s/abc/ws/3").text()).toBe("app");
  expect(await get("/s/abc/sw.js").text()).toBe("sw");
  expect(await get("/").text()).toBe("app");
});

it("gives each address the policy the build wrote for it", async () => {
  expect(get("/s/abc/").headers.get("content-security-policy")).toBe("default-src 'self'; connect-src wss: https://a.example");
  const render = get("/s/abc/~render");
  expect(await render.text()).toBe("render");
  expect(render.headers.get("content-security-policy")).toBe("sandbox");
  expect(get("/assets/a.js").headers.get("cache-control")).toBe("immutable");
});

it("serves nothing outside the folder, nor its rules", () => {
  for (const path of ["/_headers", "/_redirects", "/../secret", "/%2e%2e/secret", "/..%2fsecret", "/assets", "/missing"]) expect(get(path).status).toBe(404);
  expect(get("/%00").status).toBe(400);
  expect(get("/", "POST").status).toBe(405);
});
