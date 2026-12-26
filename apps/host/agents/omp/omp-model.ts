/**
 * [local patch: omp-model-switch] The model and thinking level of an omp terminal, from the chat's model button.
 *
 * omp takes neither from outside, but the extension Ovis adds to every omp it starts (approvals/omp.ts) runs inside it:
 * OMP_MODEL_GLUE (approvals/omp-model-glue.ts) serves omp's own list and setters on a socket beside that extension's file, `omp-<pid>.sock`, in the
 * words of pi's model route (`/v2/model`, packages/protocol/pi-ask-bridge.ts), so pane-models/pi-model.ts speaks to both.
 * Nothing is typed into the terminal, a reply under way goes on, and a change holds for this session only: omp's own
 * settings stay as they are. An omp started without the extension has no socket, and its button points to the terminal.
 */
import { lstatSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import type { HerdrPane } from "../../../../packages/protocol/protocol.ts";
import { samePaneSession } from "../../../../packages/protocol/live-session.ts";
import { paneGet, paneProcessInfo } from "../../herdr/client.ts";
import { modelBinding, type ModelHost } from "../agent-model.ts";
import { AGENT_CHANGED, ModelChangeFailed, type ModelControl } from "../common/model-control.ts";
import type { PiForegroundBridge } from "../pi/pi.ts";
import { isOmpHelper, isOmpProcess } from "./omp.ts";

/** omp may look a model up at its provider before it takes it */
const CHANGE_MS = 10_000;

/** The sockets the extensions named on an omp's command line would serve, for process `pid`. */
export function ompModelSockets(argv: readonly string[], pid: number): string[] {
  const end = argv.indexOf("--");
  const own = end < 0 ? argv : argv.slice(0, end);
  return own.flatMap((word, at) => word === "-e" && isAbsolute(own[at + 1] ?? "") ? [join(dirname(own[at + 1]!), `omp-${pid}.sock`)] : []);
}

/** A socket of this account's own. */
function ownSocket(path: string): boolean {
  try { const file = lstatSync(path); return file.isSocket() && file.uid === process.getuid?.(); } catch { return false; }
}

const socketFile = (path: string): string | null => {
  try { const { dev, ino, ctimeNs } = statSync(path, { bigint: true }); return `${dev}:${ino}:${ctimeNs}`; } catch { return null; }
};

/** The one omp in front of the pane that serves its model, or null: none does, or more than one. */
async function front(paneId: string): Promise<{ pid: number; socket: string } | null> {
  const info = await paneProcessInfo(paneId).catch(() => null);
  const found = (info?.foreground_processes ?? []).flatMap(({ pid, argv }) => {
    const words = Array.isArray(argv) ? argv.map(String) : [];
    if (typeof pid !== "number" || !isOmpProcess(words) || isOmpHelper(words)) return [];
    return [...new Set(ompModelSockets(words, pid))].filter(ownSocket).map((socket) => ({ pid, socket }));
  });
  return found.length === 1 ? found[0]! : null;
}

/** pi-model.ts names pi in what the person reads. */
const inOmpsName = (control: ModelControl): ModelControl => ({
  read: (refresh) => control.read(refresh),
  change: (change) => control.change(change).catch((error: unknown) => {
    if (error instanceof ModelChangeFailed) error.message = error.message.replace(/\bpi\b/g, "omp");
    throw error;
  }),
});

export async function ompModel(pane: HerdrPane, host: ModelHost): Promise<ModelControl | null> {
  const omp = await front(pane.pane_id);
  const file = omp === null ? null : socketFile(omp.socket);
  if (omp === null || file === null) return null;
  const connected = () => socketFile(omp.socket) === file;
  const still = async () => connected() && (await front(pane.pane_id))?.socket === omp.socket;
  const holds = async () => samePaneSession(pane, await paneGet(pane.pane_id).catch(() => null)) && await still();
  const bridge = async (): Promise<PiForegroundBridge | null> => await holds() ? { ...omp, still } : null;
  return host.live({
    binding: { token: modelBinding(pane, "pi", omp.pid, omp.socket, file), connected, holds, lost: AGENT_CHANGED },
    control: (mayWrite) => inOmpsName(host.pi(pane.pane_id, bridge, CHANGE_MS, mayWrite)),
  });
}
