import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { act, useRef } from "react";
import { AgyModelButtons, AgyModelMenu, useAgyModelMenu } from "../components/AgyModelSelect.tsx";
import { clearNewSessionDrafts, NewSessionDialog } from "../components/NewSessionDialog.tsx";
import { type AgyModelOption, agyEffortCommand, agyModelCommand, fetchAgyModels, LAST_AGY_LAUNCH_KEY, matchAgyModel, mergeAgyModels, rememberAgyLaunch, rememberedAgyLaunch, rememberedAgySelection } from "./agyLaunch.ts";
import { launchCatalog } from "./launchModels.ts";
import { MachineContext } from "./machineContext.tsx";
import { openPage, type Page } from "./page.fixture.ts";
import { SettingsProvider } from "./settings.ts";

const LISTED = [
  ["gemini-4-neon-high", "Gemini 4 Neon (High)"], ["gemini-4-neon-xhigh", "Gemini 4 Neon (XHigh)"], ["gemini-4-neon-low", "Gemini 4 Neon (Low)"],
  ["gemini-4-carbon-medium", "Gemini 4 Carbon (Medium)"], ["gemini-pro-orchestrator-neon", "Orchestrator (Neon)"],
].map(([id, label]) => ({ id: id!, label: label! }));

describe("Antigravity (agy) launch support", () => {
  it("reads the host's own model list, one row per model with its levels in order", async () => {
    const asked: string[] = [];
    const list = (models: { id: string; label: string }[]) => async (agent: string) => { asked.push(agent); return { models, efforts: [] }; };
    expect(await fetchAgyModels(list([...LISTED, { id: "--evil-flag", label: "Bad" }, { id: "two words", label: "Bad" }]))).toEqual([
      { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "high", "xhigh"] },
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon", efforts: ["medium"] },
      { id: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)", efforts: [] },
    ]);
    expect(asked).toEqual(["agy"]);
    expect(await fetchAgyModels(async () => "signed_out")).toEqual([]);
    expect(await fetchAgyModels(async () => null)).toEqual([]);
  });

  it("offers one launch choice per model, with the levels its rows list", () => {
    expect(mergeAgyModels(LISTED).map(({ id, label, efforts }) => [id, label, efforts?.map((level) => level.id)])).toEqual([
      ["gemini-4-neon", "Gemini 4 Neon", ["low", "high", "xhigh"]],
      ["gemini-4-carbon", "Gemini 4 Carbon", ["medium"]],
      ["gemini-pro-orchestrator-neon", "Orchestrator (Neon)", []],
    ]);
    const catalog = launchCatalog("agy", { models: LISTED, efforts: [] });
    expect(catalog.options.map(({ id }) => id)).toEqual(["gemini-4-neon", "gemini-4-carbon", "gemini-pro-orchestrator-neon"]);
    expect(catalog.effortsFor("gemini-4-neon").map(({ id }) => id)).toEqual(["low", "high", "xhigh"]);
    expect(catalog.effortsFor("gemini-pro-orchestrator-neon")).toEqual([]);
    expect(launchCatalog("codex", { models: LISTED, efforts: [] }).options).toHaveLength(5);
  });

  it("matches live agy metadata names and builds safe /model and /effort commands", () => {
    const models: AgyModelOption[] = [
      { id: "gemini-4-neon", label: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"] },
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon", efforts: ["low", "medium", "high"] },
      { id: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)", efforts: [] },
      { id: "gpt-oss-120b", label: "GPT-OSS 120B", efforts: ["medium"] },
    ];
    expect(matchAgyModel(models, "Gemini 4 Neon")?.id).toBe("gemini-4-neon");
    expect(matchAgyModel(models, "Gemini 4 Neon (XHigh)")?.id).toBe("gemini-4-neon");
    expect(matchAgyModel(models, "gemini-4-carbon-high")?.id).toBe("gemini-4-carbon");
    expect(matchAgyModel(models, "Orchestrator (Neon)")?.id).toBe("gemini-pro-orchestrator-neon");
    expect(matchAgyModel(models, "unknown")).toBeNull();

    // Preserves effort when supported by target model, otherwise drops suffix
    expect(agyModelCommand(models[0]!, "xhigh")).toEqual({ command: "/model gemini-4-neon-xhigh", effort: "xhigh" });
    expect(agyModelCommand(models[1]!, "xhigh")).toEqual({ command: "/model gemini-4-carbon", effort: null });
    expect(agyModelCommand(models[1]!, "high")).toEqual({ command: "/model gemini-4-carbon-high", effort: "high" });
    expect(agyModelCommand(models[2]!, "high")).toEqual({ command: "/model gemini-pro-orchestrator-neon", effort: null });
    expect(agyModelCommand(models[3]!, "high")).toEqual({ command: "/model gpt-oss-120b", effort: "medium" });
    expect(agyEffortCommand("XHigh")).toBe("/effort xhigh");
    expect(() => agyEffortCommand("ultra")).toThrow();
  });
});

describe("NewSessionDialog with Antigravity (agy)", () => {
  let page: Page;
  let submitted: Array<{ url: string; body: Record<string, unknown> }>;
  const saved = new Map<string, PropertyDescriptor | undefined>();

  beforeEach(() => {
    page = openPage("http://ovis.test/");
    for (const [key, value] of Object.entries({
      HTMLElement: page.window.HTMLElement,
      localStorage: page.window.localStorage,
      ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    })) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, value });
    }
    Object.defineProperty(page.window, "matchMedia", { configurable: true, writable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
    clearNewSessionDrafts();
    submitted = [];
    spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/agents/models")) return Response.json({ models: LISTED, efforts: [] });
      if (url.includes("workspace/create") || url.includes("tab/create")) {
        submitted.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return Response.json({ workspace_id: "w1", pane_id: "w1:p1", agent_started: true });
      }
      if (url.includes("/agent/commands")) return Response.json({ commands: [] });
      if (url.includes("/agents/catalog")) return Response.json({ agents: [] });
      if (url.includes("/agents")) return Response.json({ agents: [{ kind: "agy", label: "Antigravity" }] });
      return Response.json({ path: "/home/u", home: "/home/u", entries: [] });
    }, { preconnect: globalThis.fetch.preconnect }));
  });

  afterEach(async () => {
    clearNewSessionDrafts();
    await page.close();
    mock.restore();
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    saved.clear();
  });

  const settle = () => act(async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0)); });
  const created: Array<[string, boolean, boolean | undefined]> = [];
  const open = async (tab = false): Promise<void> => {
    created.length = 0;
    await page.render(<SettingsProvider><MachineContext.Provider value="local">
      <NewSessionDialog key={String(tab)} open defaultCwd="/home/u" prefill={{ cwd: null, name: null, agent: "agy" }}
        {...(tab && { tab: { workspaceId: "w1", workspaceLabel: "app", cwd: "/home/u", number: 2 } })}
        onClose={() => {}} onCreated={(pane, started, waits) => { created.push([pane, started, waits]); }} />
    </MachineContext.Provider></SettingsProvider>);
    await settle();
  };
  const close = () => page.render(null);
  const submit = async (): Promise<void> => {
    await act(async () => { document.querySelector<HTMLFormElement>("form.new-session-modal")!.requestSubmit(); });
    await settle();
  };

  it("fills the next dialog with the last launch and submits it as native args", async () => {
    rememberAgyLaunch("gemini-4-neon", "high");
    await open();
    expect(document.getElementById("new-session-model")?.textContent).toContain("Neon");
    await submit();
    expect(submitted[0]?.body.agent).toEqual({ kind: "agy", args: ["--model", "gemini-4-neon", "--effort", "high"] });
    expect(rememberedAgyLaunch()).toEqual({ model: "gemini-4-neon", effort: "high" });

    // a level the remembered model does not list is dropped, and what was sent is remembered
    await close();
    rememberAgyLaunch("gemini-4-carbon", "xhigh");
    await open(true);
    await submit();
    expect(submitted[1]?.url).toContain("tab/create");
    expect(submitted[1]?.body.agent).toEqual({ kind: "agy", args: ["--model", "gemini-4-carbon"] });
    expect(rememberedAgyLaunch()).toEqual({ model: "gemini-4-carbon", effort: "" });
  });

  it("drops invalid stored values", () => {
    localStorage.setItem(LAST_AGY_LAUNCH_KEY, JSON.stringify({ model: "--bad", effort: "ultra" }));
    expect(rememberedAgySelection()).toEqual({});
  });
});

describe("Antigravity (agy) chat menus", () => {
  let page: Page;
  beforeEach(() => { page = openPage("http://ovis.test/"); });
  afterEach(async () => { await page.close(); mock.restore(); });

  const rows = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  const press = (element: HTMLElement) => act(async () => { element.click(); });
  const button = (index: number) => page.container.querySelectorAll<HTMLButtonElement>(".composer-model-info button")[index]!;
  const level = () => page.container.querySelector(".composer-reasoning-short")?.textContent ?? "";

  it("sends /model and /effort from the pill, shows the pick at once, and keeps an effort the model takes", async () => {
    const sent: string[] = [];
    const errors: string[] = [];
    const fetched = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => Response.json({
      efforts: [], models: [
        { id: "gemini-4-neon-low", label: "Gemini 4 Neon (Low)" },
        { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
        { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
        { id: "gemini-4-neon-xhigh", label: "Gemini 4 Neon (XHigh)" },
        { id: "gemini-4-carbon-low", label: "Gemini 4 Carbon (Low)" },
        { id: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)" },
        { id: "gemini-4-carbon-high", label: "Gemini 4 Carbon (High)" },
        { id: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)" },
      ],
    }), { preconnect: globalThis.fetch.preconnect }));
    const Harness = () => {
      const surface = useRef<HTMLDivElement | null>(null);
      const menu = useAgyModelMenu("p1", "Gemini 4 Neon", "xhigh", async (command) => { sent.push(command); }, false, false, surface, (message) => { errors.push(message); });
      return <div ref={surface}><AgyModelMenu menu={menu} /><AgyModelButtons menu={menu} /></div>;
    };
    await page.render(<SettingsProvider><Harness /></SettingsProvider>);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    // Carbon takes no xhigh: its own default level stands
    await press(button(0));
    expect(rows().map((row) => row.querySelector(".menu-item-main")?.textContent)).toEqual(["Gemini 4 Neon", "Gemini 4 Carbon", "Orchestrator (Neon)"]);
    await press(rows()[1]!);
    expect(sent).toEqual(["/model gemini-4-carbon"]);
    expect(button(0).textContent).toContain("Carbon");
    expect(level()).toBe("");
    expect(rows()).toEqual([]);
    expect(errors).toEqual([]);
    // an inline callback must not refetch the list in a render loop
    expect(fetched.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("offers the model's levels and sends the one picked", async () => {
    const sent: string[] = [];
    spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => Response.json({
      efforts: [], models: [
        { id: "gemini-4-carbon-low", label: "Gemini 4 Carbon (Low)" },
        { id: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)" },
        { id: "gemini-4-carbon-high", label: "Gemini 4 Carbon (High)" },
      ],
    }), { preconnect: globalThis.fetch.preconnect }));
    const Harness = () => {
      const surface = useRef<HTMLDivElement | null>(null);
      const menu = useAgyModelMenu("p1", "Gemini 4 Carbon", "low", async (command) => { sent.push(command); }, false, false, surface, () => {});
      return <div ref={surface}><AgyModelMenu menu={menu} /><AgyModelButtons menu={menu} /></div>;
    };
    await page.render(<SettingsProvider><Harness /></SettingsProvider>);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await press(button(1));
    expect(rows().map((row) => row.querySelector(".menu-item-main")?.textContent)).toEqual(["low", "medium", "high"]);
    await press(rows()[2]!);
    expect(sent).toEqual(["/effort high"]);
    expect(level()).toBe("high");
  });
});
