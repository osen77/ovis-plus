/**
 * [local patch: omp-model-switch] `serveModel(pi, ctx)` in the extension, for the omp of a terminal. Plain JavaScript, run by omp; it uses what
 * approvals/extension.ts imports and what it imports itself. It never throws into omp, and never keeps it from exiting.
 */
export const OMP_MODEL_GLUE = `
import { chmodSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

let modelContext = null;
let modelServer = null;

const modelId = (model) => typeof model?.provider === "string" && typeof model.id === "string" ? model.provider + "/" + model.id : null;

/** omp's own list, and the model in force where it is not in it. An image model answers no chat. */
function modelsOffered(ctx) {
  const all = typeof ctx.models?.list === "function" ? ctx.models.list() : ctx.modelRegistry.getAvailable();
  const offered = new Map();
  for (const model of [...all, ctx.model]) {
    const id = modelId(model);
    if (id !== null && !offered.has(id) && (model === ctx.model || !/(?:^|-)image(?:$|-)/i.test(model.id))) offered.set(id, model);
  }
  return offered;
}

function modelState(pi, ctx) {
  const models = [...modelsOffered(ctx)].map(([id, model]) => {
    const efforts = Array.isArray(model.thinking?.efforts) ? model.thinking.efforts.map(String) : [];
    return { id, label: typeof model.name === "string" && model.name !== "" ? model.name : model.id, levels: efforts.length > 0 ? ["off", ...efforts] : [] };
  });
  const level = pi.getThinkingLevel();
  return { version: 2, pid: process.pid, models, current: modelId(ctx.model), thinkingLevel: typeof level === "string" ? level : null };
}

async function changeModel(pi, ctx, body) {
  const refuse = (error) => ({ version: 2, pid: process.pid, ok: false, error, message: error });
  if (body?.pid !== process.pid) return refuse("wrong_process");
  if (typeof body.model === "string") {
    const model = modelsOffered(ctx).get(body.model);
    if (model === undefined) return refuse("not_offered");
    if (await pi.setModel(model) !== true) return refuse("no_login");
  } else {
    const { models, current } = modelState(pi, ctx);
    if (typeof body.effort !== "string" || !models.find(({ id }) => id === current)?.levels.includes(body.effort)) return refuse("unsupported_effort");
    pi.setThinkingLevel(body.effort);
  }
  return { version: 2, pid: process.pid, ok: true, state: modelState(pi, ctx) };
}

function serveModel(pi, ctx) {
  modelContext = ctx;
  if (modelServer !== null || process.platform === "win32") return;
  try {
    const dir = dirname(fileURLToPath(import.meta.url));
    const socket = join(dir, "omp-" + process.pid + ".sock");
    if (Buffer.byteLength(socket) > 100) return;
    // what an omp that was killed left behind
    for (const name of readdirSync(dir)) {
      const pid = Number(/^omp-(\\d+)\\.sock$/.exec(name)?.[1] ?? 0);
      if (pid === 0) continue;
      let runs = pid !== process.pid;
      if (runs) try { process.kill(pid, 0); } catch (error) { runs = error?.code === "EPERM"; }
      if (!runs) rmSync(join(dir, name), { force: true });
    }
    const server = createServer((request, response) => {
      const send = (status, body) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(body)); };
      if (request.url !== "/v2/model" || (request.method !== "GET" && request.method !== "POST")) return send(404, {});
      let text = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => { text += chunk; if (text.length > 65536) request.destroy(); });
      request.on("end", async () => {
        try { send(200, request.method === "GET" ? modelState(pi, modelContext) : await changeModel(pi, modelContext, JSON.parse(text))); }
        catch { send(500, {}); }
      });
    });
    server.on("error", () => { modelServer = null; });
    server.listen(socket, () => { try { chmodSync(socket, 0o600); } catch {} });
    server.unref();
    modelServer = server;
    process.once("exit", () => { try { rmSync(socket, { force: true }); } catch {} });
  } catch {}
}

function stopModel() {
  modelServer?.close();
  modelServer = null;
}
`;
