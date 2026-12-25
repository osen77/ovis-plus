/** Local patch: what the session search shows, apart from how it is drawn. */
import type { HerdrPane } from "../../../../packages/protocol/protocol.ts";
import { STORED_SESSION_ARG } from "../../../../packages/protocol/session-history.ts";
import { closeness, isManagedAgent, paneOfSession, searchTerms, wholeTerms, SESSION_SEARCH_PATH, type FoundSession, type SearchAgent, type SearchPage, type SearchTarget } from "../../../../packages/protocol/session-search.ts";
// not fetch: from a phone these go to the PC, encrypted, and not to the server its page came from
import { apiFetch } from "./host.ts";

export { isManagedAgent, searchTerms, wholeTerms };
export type { FoundSession, SearchPage };

async function get<T>(part: string, query: Record<string, string | number | null | undefined>, signal?: AbortSignal): Promise<T> {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) if (value !== null && value !== undefined && value !== "") params.set(name, String(value));
  const response = await apiFetch(`${SESSION_SEARCH_PATH}/${part}?${params}`, { cache: "no-store", ...(signal ? { signal } : {}) });
  const body = await response.json().catch(() => null) as (T & { error?: { message?: string } }) | null;
  if (!response.ok || body === null) throw new Error(body?.error?.message ?? `读取失败（${response.status}）`);
  return body;
}
/** `last`: the list as the PC last read it will do, answered at once; `stale` says it was that one. */
export const fetchRecent = (last: boolean): Promise<{ sessions: FoundSession[]; stale: boolean }> => get<{ sessions: FoundSession[]; last?: true }>("recent", { last: last ? 1 : null }).then((body) => ({ sessions: body.sessions, stale: body.last === true }));
export const fetchFound = (q: string, project: string | null, signal?: AbortSignal): Promise<FoundSession[]> => get<{ sessions: FoundSession[] }>("find", { q, project }, signal).then((body) => body.sessions);
export const fetchPage = (session: Pick<FoundSession, "id" | "agent">, at: { q?: string; near?: string; before?: number; after?: number }): Promise<SearchPage> => get("page", { id: session.id, agent: session.agent, ...at });
export const fetchTarget = (session: Pick<FoundSession, "id" | "agent">): Promise<SearchTarget> => get("target", { id: session.id, agent: session.agent });

async function act(part: "rename" | "delete", body: Record<string, string>): Promise<void> {
  const response = await apiFetch(`${SESSION_SEARCH_PATH}/${part}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (response.ok) return;
  const answer = await response.json().catch(() => null) as { error?: { message?: string } } | null;
  throw new Error(answer?.error?.message ?? `没有完成（${response.status}）`);
}
export const renameStored = (session: Pick<FoundSession, "id" | "agent">, title: string): Promise<void> => act("rename", { agent: session.agent, id: session.id, title });
export const deleteStored = (session: Pick<FoundSession, "id" | "agent">): Promise<void> => act("delete", { agent: session.agent, id: session.id });

export const resumeAgent = (session: Pick<FoundSession, "id" | "agent">): { kind: SearchAgent; args: string[] } => ({ kind: session.agent, args: [STORED_SESSION_ARG[session.agent], session.id] });

export const AGENT_NAMES: Readonly<Record<SearchAgent, string>> = { claude: "Claude Code", codex: "Codex", agy: "Antigravity", omp: "OMP" };

export interface ShownSession extends FoundSession { pane: string | null; named: string; scheduled: boolean }

/** Prompts a script sends: the same opening again and again in one project, or a known probe. */
const PROBE = /^(Reply with|不要调用任何工具|WC-|Execute the task)/;
export function scheduledIds(sessions: readonly FoundSession[]): Set<string> {
  const opening = (session: FoundSession): string => `${session.project}\0${session.title.slice(0, 14)}`;
  const count = new Map<string, number>();
  for (const session of sessions) count.set(opening(session), (count.get(opening(session)) ?? 0) + 1);
  return new Set(sessions.filter((session) => PROBE.test(session.title) || count.get(opening(session))! >= 3).map((session) => session.id));
}

/** A resumed pane reports its session only after its agent is up; until then the page's own record says it is open. */
export interface Resumed { pane: string; at: number }
export function openPane(session: Pick<FoundSession, "id" | "agent">, panes: readonly HerdrPane[], resumed: ReadonlyMap<string, Resumed>, now: number): string | null {
  const shown = paneOfSession(panes, session.agent, session.id);
  if (shown) return shown.pane_id;
  const record = resumed.get(session.id);
  if (!record) return null;
  const pane = panes.find((candidate) => candidate.pane_id === record.pane);
  if (pane) return pane.agent_session ? null : record.pane;
  return now - record.at < 15_000 ? record.pane : null;
}

export function shownSessions(sessions: readonly FoundSession[], panes: readonly HerdrPane[], resumed: ReadonlyMap<string, Resumed>, now: number, scheduled: ReadonlySet<string> = scheduledIds(sessions)): ShownSession[] {
  return sessions.map((session) => {
    const pane = openPane(session, panes, resumed, now);
    // the name given in Ovis is the one people look for; the stored title still finds it
    const label = pane === null ? "" : panes.find((candidate) => candidate.pane_id === pane)?.label?.trim() ?? "";
    return { ...session, title: label || session.title, pane, named: `${label} ${session.title}`.toLowerCase(), scheduled: pane === null && scheduled.has(session.id) };
  });
}

/** Recent use counts more than old use; a scheduled job is not use. */
export function rankedProjects(sessions: readonly ShownSession[], now: number): string[] {
  const score = new Map<string, number>();
  for (const session of sessions) if (!session.scheduled) score.set(session.project, (score.get(session.project) ?? 0) + Math.exp((session.at - now) / (7 * 864e5)));
  return [...score].sort((one, other) => other[1] - one[1]).map(([project]) => project);
}

const TITLE_ROWS = 40, CLOSED_ROWS = 30, TEXT_ROWS = 50;
export interface SearchGroup { key: "closed" | "title" | "text"; label: string; rows: ShownSession[] }
export function searchGroups(ask: { sessions: readonly ShownSession[]; found: readonly ShownSession[] | null; words: readonly string[]; project: string | null; scheduled: boolean }): { groups: SearchGroup[]; hidden: number } {
  const here = ask.sessions.filter((session) => ask.project === null || session.project === ask.project);
  if (ask.words.length === 0) {
    const closed = here.filter((session) => session.pane === null), own = closed.filter((session) => ask.scheduled || !session.scheduled);
    return { groups: own.length === 0 ? [] : [{ key: "closed", label: "最近关闭", rows: own.slice(0, ask.scheduled ? 100 : CLOSED_ROWS) }], hidden: closed.length - own.length };
  }
  // a word may name the project instead, but not every one
  const near = (session: ShownSession): number => {
    const project = session.project.toLowerCase(), left = ask.words.filter((word) => !project.includes(word));
    return left.length > 0 ? closeness(session.named, left) : closeness(session.named, ask.words);
  };
  const listed = new Set(here.map((session) => session.id));
  // renamed or old sessions the recent list does not reach are found by their titles as well
  const titled = [...here, ...(ask.found ?? []).filter((session) => !listed.has(session.id))].map((session) => ({ session, near: near(session) })).filter((row) => row.near > 0)
    .sort((one, other) => other.near - one.near).slice(0, TITLE_ROWS).map(({ session }) => session);
  const ids = new Set(titled.map((session) => session.id));
  // the text's hits come later and only ever below, so no row moves under the pointer
  const text = (ask.found ?? []).filter((session) => !ids.has(session.id));
  const rank = (session: ShownSession): number => session.scheduled ? 4 : 3 - closeness(`${session.title} ${session.text}`, ask.words);
  const said = text.map((session) => ({ session, rank: rank(session) })).sort((one, other) => one.rank - other.rank).slice(0, TEXT_ROWS).map(({ session }) => session);
  return { groups: ([{ key: "title", label: "标题", rows: titled }, { key: "text", label: "聊天内容", rows: said }] satisfies SearchGroup[]).filter((group) => group.rows.length > 0), hidden: 0 };
}

export function marked(text: string, terms: readonly string[]): { text: string; hit: boolean }[] {
  if (terms.length === 0) return [{ text, hit: false }];
  const pattern = new RegExp(`(${[...terms].sort((one, other) => other.length - one.length).map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text.split(pattern).map((part, at) => ({ text: part, hit: at % 2 === 1 })).filter((part) => part.text !== "");
}

/** Markdown without its signs: the preview is for recognising a session, not for reading a document. */
export function plain(text: string): string {
  return text.replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1").replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*$\n?/gm, "").replace(/^\s*\|(.*)\|\s*$/gm, (_, cells: string) => cells.split("|").map((cell) => cell.trim()).join(" · "))
    .replace(/^\s*```.*$\n?/gm, "").replace(/^#{1,6}\s+/gm, "").replace(/\*\*|`/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** The row's line starts a little before the hit, so the hit is seen before the line is cut. */
export function fromHit(text: string, terms: readonly string[], lead: number): string {
  const lower = text.toLowerCase(), hits = terms.map((term) => lower.indexOf(term)).filter((at) => at >= 0);
  const from = hits.length === 0 ? 0 : Math.min(...hits) - lead;
  return from > 4 ? `…${text.slice(from)}` : text;
}
/** A piece of the row's own text around its hit: it leads the preview to that very message. */
export function nearHit(text: string, terms: readonly string[]): string {
  const lower = text.toLowerCase(), at = lower.indexOf(terms.find((term) => lower.includes(term)) ?? "\0");
  return at < 0 ? "" : text.slice(Math.max(0, at - 12), at + 28);
}

export function when(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 6e4), date = new Date(at), today = new Date(now);
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(date.toDateString()).getTime()) / 864e5);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  if (days <= 0) return `${Math.floor(minutes / 60)} 小时前`;
  if (days === 1) return "昨天";
  if (days < 7) return `${days} 天前`;
  const day = `${date.getMonth() + 1}月${date.getDate()}日`;
  return date.getFullYear() === today.getFullYear() ? day : `${date.getFullYear()}年${day}`;
}
