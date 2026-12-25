/** Local patch: GET /api/session-search/{recent,find,page,target}, POST …/{rename,delete}. It shows prompt text: a watching device gets none of it. */
import { isManagedAgent, isSearchAgent, SESSION_SEARCH_PATH } from "../../../packages/protocol/session-search.ts";
import { sessionSnapshot } from "../herdr/client.ts";
import { errorResponse } from "../herdr/worded-errors.ts";
import { defaultRoots, findSessions, recentSessions, runCcs, SESSION_FILE_ID, sessionPage, SessionSearchError, sessionTarget, type RunCcs, type SessionRoots } from "../panes/session-search.ts";
import { cleanTitle, deleteSession, nameOnTab, renameSession, type RunTool } from "../panes/session-manage.ts";
import { badRequest, jsonResponse, readJsonObject, setRequestRoute } from "../platform/http.ts";

export interface SessionSearchOptions { readOnly: boolean; changed?: () => void; ccs?: RunCcs; roots?: SessionRoots; snapshot?: typeof sessionSnapshot; tool?: RunTool; onTab?: typeof nameOnTab }
const FRESH = { "cache-control": "no-store" };
type Listed = Awaited<ReturnType<typeof recentSessions>>;
let recent: { at: number; ccs: RunCcs; reading: Promise<Listed> } | null = null;
let last: { at: number; ccs: RunCcs; sessions: Listed } | null = null;
const LAST_MS = 24 * 3_600_000;

const cursor = (value: string | null): number | undefined => value !== null && /^\d{1,15}$/.test(value) ? Number(value) : undefined;

export async function handleSessionSearchRequest(request: Request, url: URL, options: SessionSearchOptions): Promise<Response> {
  const part = url.pathname.slice(SESSION_SEARCH_PATH.length + 1);
  if (!["recent", "find", "page", "target", "rename", "delete"].includes(part)) return jsonResponse({ error: { code: "not_found", message: "unknown endpoint" } }, 404);
  // the route's name only: a query is never logged
  setRequestRoute(`${SESSION_SEARCH_PATH}/${part}`);
  const writes = part === "rename" || part === "delete";
  if (request.method !== (writes ? "POST" : "GET")) return badRequest("method_not_allowed", writes ? "use POST" : "use GET");
  if (options.readOnly) return jsonResponse({ error: { code: "read_only", message: "this device can only watch" } }, 403);
  const { ccs = runCcs, roots = defaultRoots(), snapshot = sessionSnapshot } = options;
  const query = (url.searchParams.get("q") ?? "").slice(0, 200), { signal } = request;
  try {
    if (writes) {
      const asked = await readJsonObject<{ agent?: unknown; id?: unknown; title?: unknown }>(request);
      if (asked instanceof Response) return asked;
      const { agent, id } = asked;
      if (!isManagedAgent(agent) || typeof id !== "string" || !SESSION_FILE_ID.test(id)) return badRequest("invalid_session", "agent and id must name a Claude Code or Codex session");
      if (part === "delete") await deleteSession(agent, id, (await snapshot()).panes, roots, options.tool);
      else {
        const title = cleanTitle(asked.title);
        if (title === "") return badRequest("missing_title", "title is required");
        await renameSession(agent, id, title, options.tool);
        // the title is kept by now: a tab that could not follow is no failure of it
        if (await (options.onTab ?? nameOnTab)(agent, id, title).catch(() => false)) options.changed?.();
      }
      // the next reading is a new one, also for a page that takes the last list at once
      recent = last = null;
      return jsonResponse({ ok: true }, 200, FRESH);
    }
    if (part === "recent") {
      // one read serves the devices that open together
      const settled = recent !== null && recent.ccs === ccs && Date.now() - recent.at <= 5_000;
      if (!settled) {
        const asked = recent = { at: Date.now(), ccs, reading: recentSessions(ccs, roots) };
        asked.reading.then((sessions) => { if (recent === asked) last = { at: Date.now(), ccs, sessions }; }, () => { if (recent === asked) recent = null; });
      }
      // a page just loaded takes the list as last read at once, and asks again for the one now being read
      if (url.searchParams.get("last") === "1" && last !== null && last.ccs === ccs && Date.now() - last.at < LAST_MS) return jsonResponse({ sessions: last.sessions, last: true }, 200, FRESH);
      return jsonResponse({ sessions: await recent!.reading }, 200, FRESH);
    }
    if (part === "find") {
      const project = url.searchParams.get("project");
      if (project !== null && (project === "" || project.length > 200)) return badRequest("invalid_project", "project must be a project's name");
      return jsonResponse({ sessions: await findSessions(ccs, query, project, signal, roots) }, 200, FRESH);
    }
    const agent = url.searchParams.get("agent"), id = url.searchParams.get("id") ?? "";
    if (!isSearchAgent(agent) || !SESSION_FILE_ID.test(id)) return badRequest("invalid_session", "agent and id must name a session");
    if (part === "target") return jsonResponse(await sessionTarget(agent, id, (await snapshot()).panes, roots, ccs, signal), 200, FRESH);
    const before = cursor(url.searchParams.get("before")), after = cursor(url.searchParams.get("after"));
    return jsonResponse(await sessionPage({
      agent, id, query, near: (url.searchParams.get("near") ?? "").slice(0, 400),
      ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }),
    }, roots, ccs, signal), 200, FRESH);
  } catch (error) {
    if (error instanceof SessionSearchError) return jsonResponse({ error: { code: error.code, message: error.message } }, error.status === 499 ? 408 : error.status, FRESH);
    return errorResponse(error);
  }
}
