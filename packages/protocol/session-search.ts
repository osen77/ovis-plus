/** Local patch: search every stored session of this PC (ccs) and open it with its own agent. */
import type { PaneInfo } from "./runtime-api.ts";
import { paneShowingSession } from "./session-history.ts";

export const SESSION_SEARCH_PATH = "/api/session-search";
export const SEARCH_AGENTS = ["claude", "codex", "agy", "omp"] as const;
export type SearchAgent = (typeof SEARCH_AGENTS)[number];
export const isSearchAgent = (value: unknown): value is SearchAgent => (SEARCH_AGENTS as readonly unknown[]).includes(value);

/** Those whose stored sessions can be renamed and deleted. */
export type ManagedAgent = Extract<SearchAgent, "claude" | "codex">;
export const isManagedAgent = (value: unknown): value is ManagedAgent => value === "claude" || value === "codex";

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

/** The words as typed. */
export const wholeTerms = (query: string): string[] => [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);

const CJK = "\\u3040-\\u30ff\\u3400-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff";
const RUNS = new RegExp(`[${CJK}]+|[^${CJK}]+`, "g"), IS_CJK = new RegExp(`^[${CJK}]`);
let words: Intl.Segmenter | null | undefined;
/** Chinese as words of two letters and more. A lone letter (的, 重, 栏) says little and is left out; letters the dictionary leaves apart go in pairs. */
function cjkPieces(run: string): string[] {
  if (run.length < 3) return [run];
  words ??= typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : null;
  if (words === null) return [run];
  const out: string[] = [];
  let apart = "";
  const settle = (): void => {
    if (apart.length === 2 || apart.length === 3) out.push(apart);
    else for (let at = 0; at + 1 < apart.length; at += apart.length % 2 === 0 ? 2 : 1) out.push(apart.slice(at, at + 2));
    apart = "";
  };
  for (const { segment } of words.segment(run)) { if (segment.length === 1) apart += segment; else { settle(); out.push(segment); } }
  settle();
  return out.length === 0 ? [run] : out;
}
/** What one typed word looks for: nobody types a space between Figma and 导出, nor inside 会话重命名. */
export function termPieces(term: string): string[] {
  const runs = (term.match(RUNS) ?? []).map((run) => IS_CJK.test(run) ? run : run.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")).filter(Boolean);
  const pieces = runs.flatMap((run) => IS_CJK.test(run) ? cjkPieces(run) : [run]), long = pieces.filter((piece) => piece.length > 1);
  return long.length > 0 ? long : [term];
}
export const searchTerms = (query: string): string[] => [...new Set(wholeTerms(query).flatMap(termPieces))].slice(0, 10);

const flat = (text: string): string => text.toLowerCase().replace(/[\s\-_./:]+/g, "");
/** 3: every typed word as it was typed, whatever its spaces and hyphens; 2: every piece of them; 1: a long word but for one piece; 0: less. */
export function closeness(text: string, wholes: readonly string[]): 0 | 1 | 2 | 3 {
  const lower = text.toLowerCase(), tight = flat(text);
  let least: 0 | 1 | 2 | 3 = 3;
  for (const whole of wholes) {
    const bare = flat(whole);
    if (saysWords(lower, [whole])) continue;
    // "ovis" inside "provision" is a weaker find than a word of its own
    if (lower.includes(whole)) { least = Math.min(least, 2) as 1 | 2; continue; }
    if (bare.length > 1 && tight.includes(bare)) continue;
    const pieces = termPieces(whole), missing = pieces.filter((piece) => !lower.includes(piece)).length;
    if (missing > 1 || (missing === 1 && pieces.length < 3)) return 0;
    least = Math.min(least, missing === 0 ? 2 : 1) as 1 | 2;
  }
  return least;
}

/** Every word is there, and a Latin one starts a word: "ovis" is not said by "provision". */
export function saysWords(text: string, terms: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return terms.every((term) => {
    for (let at = lower.indexOf(term); at >= 0; at = lower.indexOf(term, at + 1)) if (at === 0 || !/[a-z0-9]/.test(term[0]!) || !/[a-z0-9]/.test(lower[at - 1]!)) return true;
    return false;
  });
}
