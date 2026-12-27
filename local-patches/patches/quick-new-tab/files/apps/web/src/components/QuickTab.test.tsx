import { afterEach, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { act } from "react";
import { openPage, type Page } from "../lib/page.fixture.ts";
import { MachineContext } from "../lib/machineContext.tsx";
import { invalidateAgentKinds } from "../lib/dialogCache.ts";
import { quickAgent, quickTabBusy, rememberQuickAgent } from "../lib/quickTab.ts";
import { SettingsProvider } from "../lib/settings.ts";
import { clearNewSessionDrafts, NewSessionDialog } from "./NewSessionDialog.tsx";

let page: Page;
let sent: { url: string; body: Record<string, unknown> }[];
let answer: () => Promise<Response>;
const saved = ["HTMLElement", "ResizeObserver"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);

beforeEach(() => {
  page = openPage("http://ovis.test/");
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: page.window.HTMLElement });
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: class { observe() {} unobserve() {} disconnect() {} } });
  Object.defineProperty(page.window, "matchMedia", { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  clearNewSessionDrafts();
  invalidateAgentKinds("local");
  sent = [];
  answer = async () => Response.json({ workspace_id: "w1", pane_id: "p2", agent_started: true });
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.includes("/tab/create")) { sent.push({ url, body: JSON.parse(String(init?.body)) }); return answer(); }
    if (url.includes("/agent/commands")) return Response.json({ commands: [] });
    if (url.includes("/agents/")) return Response.json({ models: [], efforts: [], agents: [] });
    if (url.includes("/agents")) return Response.json({ agents: [{ kind: "claude", label: "Claude" }, { kind: "codex", label: "Codex" }] });
    return Response.json({});
  }, { preconnect: globalThis.fetch.preconnect }));
});
afterEach(async () => {
  await page.close();
  mock.restore();
  for (const [name, was] of saved) { if (was) Object.defineProperty(globalThis, name, was); else Reflect.deleteProperty(globalThis, name); }
});

const draw = async () => {
  const created = mock((_pane: string) => {});
  const shown = mock(() => {});
  await page.render(<SettingsProvider><MachineContext.Provider value="local">
    <NewSessionDialog open defaultCwd={null} onClose={() => {}} onCreated={created}
      tab={{ workspaceId: "w1", workspaceLabel: "demo", cwd: "/work", number: 2, quick: { still: () => true, onShown: shown } }} />
  </MachineContext.Provider></SettingsProvider>);
  for (let i = 0; i < 20; i++) await act(async () => { await Promise.resolve(); });
  return { created, shown };
};
const dialog = () => document.querySelector("form.new-session-modal");

it("starts the agent last used in the workspace once, drawing no dialog", async () => {
  rememberQuickAgent("codex");
  const { created } = await draw();
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toMatchObject({ workspace_id: "w1", cwd: "/work", agent: { kind: "codex" } });
  expect(sent[0]!.body.first_message).toBeUndefined();
  expect(created.mock.calls[0]?.[0]).toBe("p2");
  expect(dialog()).toBeNull();
});

it("marks the workspace busy while the agent starts", async () => {
  const gate = Promise.withResolvers<Response>();
  answer = () => gate.promise;
  const { created } = await draw();
  expect(quickTabBusy()).toBe(true);
  expect(dialog()).toBeNull();
  await act(async () => { gate.resolve(Response.json({ workspace_id: "w1", pane_id: "p2", agent_started: true })); await gate.promise; });
  for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  expect(created).toHaveBeenCalledTimes(1);
});

it("draws the dialog with the reason when the launch fails, and does not try again", async () => {
  answer = async () => Response.json({ workspace_id: "w1", pane_id: "p2", agent_started: false, error: { code: "agent_start_failed", message: "Still starting" } });
  const { created, shown } = await draw();
  expect(sent).toHaveLength(1);
  expect(created).not.toHaveBeenCalled();
  expect(shown).toHaveBeenCalledTimes(1);
  expect(dialog()?.textContent).toContain("Still starting");
  expect(quickTabBusy()).toBe(false);
});

it("asks when the agent last used is no longer offered", async () => {
  rememberQuickAgent("gone");
  await draw();
  expect(sent).toHaveLength(0);
  expect(dialog()).not.toBeNull();
});

it("keeps the last real agent through a Shell", () => {
  rememberQuickAgent("codex");
  rememberQuickAgent("");
  expect(quickAgent()).toBe("codex");
});
