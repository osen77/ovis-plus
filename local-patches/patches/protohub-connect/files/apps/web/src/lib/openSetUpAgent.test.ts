import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { act, createElement } from "react";
import { SETUP_ROW_KEY } from "./firstHints.ts";
import { host } from "./host.ts";
import { openSetUpAgent } from "./openSetUpAgent.ts";
import { openPage, type Page } from "./page.fixture.ts";
import { FIRST_RUN, GUIDE_STORAGE_KEY } from "./setupGuideFlow.ts";
import { DEFAULT_SETTINGS } from "./settings-model.ts";
import { useSetupGuide } from "./useSetupGuide.ts";

let page: Page;
let hook: ReturnType<typeof useSetupGuide>;
let restore: (() => void)[] = [];
beforeEach(() => { page = openPage(); });
afterEach(async () => { for (const back of restore.splice(0)) back(); await page.close(); });

async function firstRun(openSetUp: () => Promise<boolean>): Promise<void> {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ revision: 0, preferences: {} })) as unknown as typeof fetch;
  restore.push(() => { globalThis.fetch = real; });
  function Probe() { hook = useSetupGuide({ enabled: true, workspaces: 0, pairingGate: "open", watching: false, openSetUp }); return null; }
  await page.render(createElement(Probe));
  for (let i = 0; i < 20 && !hook.settled; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
}

it("opens what the app set up in place of the guide, and leaves the sidebar's Setup row for the phone", async () => {
  let opened = 0;
  await firstRun(async () => { opened += 1; return true; });
  expect([opened, hook.settled, hook.guide]).toEqual([1, true, null]);
  expect(page.window.localStorage.getItem(SETUP_ROW_KEY)).toBe("on");
  expect(JSON.parse(page.window.localStorage.getItem(GUIDE_STORAGE_KEY)!).status).toBe("closed");
});

it("shows the guide when nothing was set up or it could not open", async () => {
  await firstRun(async () => false);
  expect(hook.guide).toEqual(FIRST_RUN);
});

it("starts the agent the app names in the folder made for it, and none without the app", async () => {
  const create = spyOn(host.workspaces, "createWorkspace").mockResolvedValue({ pane_id: "w1:p1" } as never);
  restore.push(() => create.mockRestore());
  const opened: unknown[] = [];
  const open = () => openSetUpAgent(DEFAULT_SETTINGS, (...made) => opened.push(made));
  expect(await open()).toBe(false);
  expect(create).not.toHaveBeenCalled();
  (window as { ovisSetUpAgent?: unknown }).ovisSetUpAgent = async () => "omp";
  restore.push(() => { delete (globalThis.window as { ovisSetUpAgent?: unknown } | undefined)?.ovisSetUpAgent; });
  expect(await open()).toBe(true);
  expect(create.mock.calls[0]![0]).toMatchObject({ cwd: "~/Ovis", agent: { kind: "omp" } });
  expect(opened).toEqual([["w1:p1", true]]);
  const failed = spyOn(console, "error").mockImplementation(() => {});
  restore.push(() => failed.mockRestore());
  create.mockRejectedValue(new Error("no"));
  expect(await open()).toBe(false);
});
