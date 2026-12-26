/** [local patch: omp-model-switch] The extension's model socket, asked as the chat asks it. */
import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extensionArgs } from "../../approvals/extension.ts";
import { OMP_MODEL_GLUE } from "../../approvals/omp-model-glue.ts";
import { piModelControl } from "../../pane-models/pi-model.ts";
import { ompModelSockets } from "./omp-model.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "ompm-")));
afterEach(() => { for (const name of readdirSync(root)) rmSync(join(root, name), { force: true }); });

const model = (provider: string, id: string, efforts: string[] = []) => ({ provider, id, name: id.toUpperCase(), thinking: efforts.length > 0 ? { efforts } : undefined });
const OPUS = model("toolpai", "claude-opus-5-6", ["low", "high"]), GPT = model("toolpai", "gpt-6.2-sol", ["low", "medium"]);
const LOCKED = model("other", "locked"), PLAIN = model("toolpai", "plain"), IMAGE = model("toolpai", "gpt-image-2.5");

/** omp's side: its list, its model in force, and its setters. */
async function omp() {
  const args = extensionArgs([], { command: "true", args: [] }, root, `${OMP_MODEL_GLUE}\nexport { serveModel, stopModel };`);
  const file = args[args.indexOf("-e") + 1]!;
  const { serveModel, stopModel } = await import(file) as { serveModel: (pi: unknown, ctx: unknown) => void; stopModel: () => void };
  const now = { model: OPUS as typeof OPUS, level: "high" };
  const pi = {
    getThinkingLevel: () => now.level,
    setThinkingLevel: (level: string) => { now.level = level; },
    setModel: async (to: typeof OPUS) => { if (to === LOCKED) return false; now.model = to; return true; },
  };
  serveModel(pi, { get model() { return now.model; }, models: { list: () => [OPUS, GPT, LOCKED, PLAIN, IMAGE] } });
  const [socket] = ompModelSockets(["omp", ...args], process.pid);
  for (let tries = 0; !existsSync(socket!) && tries < 100; tries += 1) await Bun.sleep(10);
  const bridge = { pid: process.pid, socket: socket!, still: async () => true };
  return { now, stopModel, socket: socket!, control: (allowed = true) => piModelControl("p1", async () => bridge, undefined, () => allowed) };
}

describe.skipIf(process.platform === "win32")("omp's model from the chat", () => {
  it("lists what omp offers, and sets the model and the level in omp itself", async () => {
    writeFileSync(join(root, "omp-999999.sock"), "");
    const { now, control, socket, stopModel } = await omp();
    // left by an omp that is gone
    expect(existsSync(join(root, "omp-999999.sock"))).toBe(false);
    const chat = control();
    const first = await chat.read();
    expect(first?.current).toEqual({ model: "toolpai/claude-opus-5-6", effort: "high" });
    expect(first?.models.map(({ id }) => id)).toEqual(["toolpai/claude-opus-5-6", "toolpai/gpt-6.2-sol", "other/locked", "toolpai/plain"]);
    expect(first?.efforts.map(({ id }) => id)).toEqual(["off", "low", "high"]);
    await chat.change({ model: "toolpai/gpt-6.2-sol" });
    expect(now.model).toBe(GPT);
    expect((await chat.read())?.efforts.map(({ id }) => id)).toEqual(["off", "low", "medium"]);
    await chat.change({ effort: "medium" });
    expect(now.level).toBe("medium");
    stopModel();
    await Bun.sleep(20);
    expect(existsSync(socket)).toBe(false);
  });

  it("changes nothing it was not offered, or may not write", async () => {
    const { now, control, stopModel } = await omp();
    const chat = control();
    await chat.read();
    await expect(chat.change({ model: "toolpai/nothing" })).rejects.toThrow("no longer offers");
    await expect(chat.change({ model: "toolpai/gpt-image-2.5" })).rejects.toThrow("no longer offers");
    await expect(chat.change({ model: "other/locked" })).rejects.toThrow("no login");
    await expect(chat.change({ effort: "max" })).rejects.toThrow("does not offer this thinking level");
    const held = control(false);
    await held.read();
    await expect(held.change({ model: "toolpai/gpt-6.2-sol" })).rejects.toThrow("nothing was sent");
    expect(now).toEqual({ model: OPUS, level: "high" });
    stopModel();
  });

  it("finds the socket only by an extension on omp's own command line", () => {
    expect(ompModelSockets(["omp", "-e", "/s/a.js", "-r", "x"], 7)).toEqual(["/s/omp-7.sock"]);
    expect(ompModelSockets(["omp", "-e", "a.js"], 7)).toEqual([]);
    expect(ompModelSockets(["omp", "--", "-e", "/s/a.js"], 7)).toEqual([]);
  });
});
