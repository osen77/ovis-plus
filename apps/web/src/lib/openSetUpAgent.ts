import { host } from "./host.ts";
import type { LaunchModes } from "./agentLaunchMode.ts";
import { createRequest, newSessionLaunch } from "./newSession.ts";

/** made at the sign-in (apps/desktop/src/main.ts closeSetup). Not the home folder itself: OMP started there moves to a temp folder, where files are lost and the chat does not find its session */
const FOLDER = "~/Ovis";

/**
 * [local patch: protohub-connect] The desktop app's sign-in just set an agent up: a session of it opens at once, in the
 * folder the app made for it, in place of the setup guide. False when the app set none up, or it could not open: the guide is shown then.
 */
export async function openSetUpAgent(modes: LaunchModes, opened: (paneId: string, agentStarted: boolean) => void): Promise<boolean> {
  try {
    const agent = await (window as { ovisSetUpAgent?: () => Promise<string | null> }).ovisSetUpAgent?.() ?? null;
    if (agent === null) return false;
    const launch = newSessionLaunch({ agent, model: "", effort: "", prompt: "" }, modes);
    if ("fault" in launch) return false;
    const made = await host.workspaces.createWorkspace(createRequest({ tab: null, directory: FOLDER, name: "" }, launch, null));
    // one that did not start is opened too: its terminal shows why
    opened(made.pane_id, made.agent_started !== false);
    return true;
  } catch (error) {
    console.error("opening the agent set up here", error);
    return false;
  }
}
