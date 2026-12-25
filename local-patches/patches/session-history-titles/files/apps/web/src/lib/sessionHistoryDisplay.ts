import type { HerdrPane, SessionHistoryAgent, SessionHistoryRow } from "../../../../packages/protocol/protocol.ts";
import { shortPathTitle, stripPaneChrome } from "./paneName.ts";
import { plainText } from "./plainText.ts";
import { agentName } from "./runtimeMove.ts";
import { paneShowingSession } from "./sessionHistory.ts";
import { titleOnlyNamesAgent } from "./sidebarAgents.ts";

export type SessionHistoryRowWithLast = SessionHistoryRow & { lastMessage?: string | null };

export function cleanSessionLine(text: string | null | undefined): string | null {
  if (typeof text !== "string") return null;
  const collapsed = plainText(text).replace(/\s+/gu, " ").trim();
  return collapsed === "" ? null : collapsed;
}

const LEADING_STATUS_GLYPH = /^[✳⠂⠐⠠⠄⠁⠈⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏●○◉◈❖✦✧★☆]\s*/u;

function livePaneTitle(pane: HerdrPane | undefined, agent: SessionHistoryAgent): string | null {
  if (pane === undefined) return null;
  const source = pane.title?.trim() || pane.terminal_title_stripped?.trim() || pane.terminal_title?.trim() || "";
  if (source === "") return null;
  const raw = shortPathTitle(stripPaneChrome(source, pane.agent)).replace(LEADING_STATUS_GLYPH, "").trim();
  if (raw === "" || raw === pane.pane_id) return null;
  if (titleOnlyNamesAgent(raw, [agent, agentName(agent)])) return null;
  return raw;
}

export function sessionRowDisplay(input: {
  row: SessionHistoryRowWithLast;
  panes: readonly HerdrPane[];
  workspaceId: string;
  agent: SessionHistoryAgent;
  shown: HerdrPane | undefined;
}): { title: string; detail: string | null; isId: boolean } {
  const { row, panes, workspaceId, agent, shown } = input;
  const titlePane = shown ?? paneShowingSession(panes, workspaceId, agent, row.id);
  const paneLabel = titlePane?.label?.trim() || null;
  const storedTitle = row.title?.trim() || null;
  const resolvedTitle = paneLabel ?? storedTitle ?? livePaneTitle(titlePane, agent);
  const latest = cleanSessionLine(row.lastMessage ?? row.firstMessage);
  const title = resolvedTitle ?? latest ?? row.id;
  const detail = resolvedTitle !== null && latest !== null && latest !== title ? latest : null;
  return { title, detail, isId: resolvedTitle === null && latest === null };
}
