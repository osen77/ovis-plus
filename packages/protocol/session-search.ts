/** Local patch: search every stored session of this PC (ccs) and open it with its own agent. */
import type { PaneInfo } from "./runtime-api.ts";
import { paneShowingSession } from "./session-history.ts";

export const SESSION_SEARCH_PATH = "/api/session-search";
export const SEARCH_AGENTS = ["claude", "codex", "agy", "omp"] as const;
export type SearchAgent = (typeof SEARCH_AGENTS)[number];
export const isSearchAgent = (value: unknown): value is SearchAgent => (SEARCH_AGENTS as readonly unknown[]).includes(value);

export interface FoundSession {
  id: string;
  agent: SearchAgent;
  title: string;
  project: string;
  /** last activity, ms */
  at: number;
  /** the last thing said, or the text around the hit */
  text: string;
}
/** `note`: a hit in a command the agent ran or in a summary, shown only as the piece around it. */
export interface SearchMessage { role: "user" | "assistant" | "note"; text: string; hit?: true }
/** Cursors are the reader's own: `before` pages to older messages, `after` to newer ones; null at that end. */
export interface SearchPage { messages: SearchMessage[]; before: number | null; after: number | null }
/** Where a session opens: the pane already showing it, else its folder and the workspace on that folder. */
export interface SearchTarget { pane_id: string | null; workspace_id: string | null; cwd: string | null }

export function paneOfSession<T extends PaneInfo>(panes: readonly T[], agent: SearchAgent, id: string): T | undefined {
  return panes.find((pane) => paneShowingSession([pane], pane.workspace_id, agent, id) !== undefined);
}

export const searchTerms = (query: string): string[] => [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);

/** Every word is there, and a Latin one starts a word: "ovis" is not said by "provision". */
export function saysWords(text: string, terms: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return terms.every((term) => {
    for (let at = lower.indexOf(term); at >= 0; at = lower.indexOf(term, at + 1)) if (at === 0 || !/[a-z0-9]/.test(term[0]!) || !/[a-z0-9]/.test(lower[at - 1]!)) return true;
    return false;
  });
}
