/** Local patch: finds a session of this PC and opens it: its pane when it has one, else its own agent on the same session. */
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import type { HerdrPane } from "../../../../packages/protocol/protocol.ts";
import { host } from "../lib/host.ts";
import { isImeComposingKey } from "../lib/ime.ts";
import { AGENT_NAMES, fetchFound, fetchTarget, fromHit, rankedProjects, resumeAgent, scheduledIds, searchGroups, searchTerms, shownSessions, when, type FoundSession, type Resumed, type ShownSession } from "../lib/sessionSearch.ts";
import { useMediaQuery } from "../lib/useMediaQuery.ts";
import { AgentMark } from "./AgentMark.tsx";
import { readRecent, recentStore } from "./SessionSearch.tsx";
import { Marked, SessionSearchPreview } from "./SessionSearchPreview.tsx";
import { UiDialog } from "./ui/Dialog.tsx";

const CHIPS = 5, TYPING_MS = 140, FOUND_KEPT_MS = 60_000;
const NO_SESSIONS: readonly FoundSession[] = [];
/** past openings: what was found, and what was resumed here a moment ago */
const foundKept = new Map<string, { at: number; sessions: FoundSession[] }>();
const resumed = new Map<string, Resumed>();

const said = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

interface RowProps { id: string; session: ShownSession; picked: boolean; busy: boolean; terms: readonly string[]; showProject: boolean; lead: number; now: number; onPick: (id: string) => void; onOpen: (session: ShownSession) => void }
const Row = memo(function Row({ id, session, picked, busy, terms, showProject, lead, now, onPick, onOpen }: RowProps) {
  const time = when(session.at, now);
  return <div id={id} role="option" aria-selected={picked} data-id={session.id} className={`ssearch-row${picked ? " is-picked" : ""}${session.pane !== null ? " is-open" : ""}${busy ? " is-busy" : ""}`}
    onMouseMove={() => { if (!picked) onPick(session.id); }} onClick={() => onOpen(session)}>
    <span className="ssearch-mark" title={AGENT_NAMES[session.agent]}><AgentMark agent={session.agent} size={18} /></span>
    <span className="ssearch-copy">
      <span className="ssearch-name"><span className="ssearch-title"><Marked text={session.title} terms={terms} /></span>{session.pane !== null && <span className="ssearch-opened">已打开</span>}</span>
      <span className="ssearch-line">{showProject && <span className="ssearch-project">{session.project}</span>}<time>{time}</time><span className="ssearch-said"><Marked text={fromHit(session.text, terms, lead)} terms={terms} /></span></span>
    </span>
    <span className="ssearch-side"><time title={new Date(session.at).toLocaleString()}>{time}</time>
      <span className="ssearch-act">{busy ? <><i className="ssearch-spin" />恢复中</> : session.pane !== null ? "前往" : "继续"}</span></span>
  </div>;
});

export interface SessionSearchPanelProps {
  panes: readonly HerdrPane[];
  paused: boolean;
  onClose: () => void;
  onSelect: (paneId: string, view?: "terminal") => void;
  onStarted: (paneId: string) => void;
}

export function SessionSearchPanel({ panes, paused, onClose, onSelect, onStarted }: SessionSearchPanelProps) {
  const base = useId();
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), chips = useRef<HTMLDivElement>(null);
  const wide = useMediaQuery("(min-width: 769px)");
  const [typed, setTyped] = useState("");
  // the words searched for: an input method's half-typed letters are not among them
  const [query, setQuery] = useState("");
  const [project, setProject] = useState<string | null>(null);
  const [withScheduled, setWithScheduled] = useState(false);
  const [recent, setRecent] = useState<readonly FoundSession[] | null>(recentStore.sessions);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [found, setFound] = useState<{ key: string; sessions: readonly FoundSession[]; error?: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [fault, setFault] = useState<{ id: string; text: string; pane?: string } | null>(null);
  const now = useMemo(() => Date.now(), [recent, found, panes]);

  useEffect(() => {
    let gone = false;
    setRecentError(null);
    recentStore.told.add(setRecent);
    readRecent().then((sessions) => { if (!gone) setRecent(sessions); }, (reason: unknown) => { if (!gone) setRecentError(said(reason)); });
    return () => { gone = true; recentStore.told.delete(setRecent); };
  }, [retry]);

  const terms = useMemo(() => searchTerms(query), [query]);
  const words = terms.join(" "), key = `${project ?? ""}\0${words}`;
  useEffect(() => {
    if (words === "") return;
    const kept = foundKept.get(key);
    if (kept && Date.now() - kept.at < FOUND_KEPT_MS) { setFound({ key, sessions: kept.sessions }); return; }
    const asked = new AbortController();
    const timer = window.setTimeout(() => {
      fetchFound(words, project, asked.signal).then((sessions) => {
        if (foundKept.size > 60) foundKept.clear();
        foundKept.set(key, { at: Date.now(), sessions });
        if (!asked.signal.aborted) setFound({ key, sessions });
      }, (reason: unknown) => { if (!asked.signal.aborted) setFound({ key, sessions: [], error: said(reason) }); });
    }, TYPING_MS);
    return () => { window.clearTimeout(timer); asked.abort(); };
  }, [key, words, project, retry]);

  const all = useMemo(() => {
    const known = new Set((recent ?? []).map((session) => session.id));
    // a session just begun in a pane may not be in the list yet
    const started = panes.flatMap((pane): FoundSession[] => {
      const id = pane.agent_session?.value, agent = pane.agent_session?.agent;
      if (pane.agent_session?.kind !== "id" || !id || known.has(id) || (agent !== "claude" && agent !== "codex" && agent !== "agy" && agent !== "omp")) return [];
      return [{ id, agent, title: pane.label || pane.terminal_title_stripped || "新会话", project: (pane.cwd ?? "").split("/").pop() ?? "", at: now, text: "" }];
    });
    return shownSessions([...started, ...recent ?? NO_SESSIONS], panes, resumed, now);
  }, [recent, panes, now, busy]);
  const answered = words !== "" && found?.key === key ? found : null;
  const { groups, hidden } = useMemo(() => {
    const titles = new Map(all.map((session) => [session.id, session]));
    const hits = answered && shownSessions(answered.sessions, panes, resumed, now, scheduledIds([...recent ?? NO_SESSIONS, ...answered.sessions.filter((session) => !titles.has(session.id))])).map((session) => {
      const known = titles.get(session.id);
      return known ? { ...session, title: known.title } : session;
    });
    return searchGroups({ sessions: all, found: hits, terms, project, scheduled: withScheduled });
  }, [all, recent, answered, panes, now, terms, project, withScheduled]);
  const rows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);
  const at = Math.max(0, rows.findIndex((row) => row.id === picked));
  const current = rows[at];
  const loading = (recent === null && recentError === null) || (words !== "" && answered === null);

  const projects = useMemo(() => rankedProjects(all, Date.now()), [all]);
  const shownProjects = useMemo(() => {
    const top = projects.slice(0, CHIPS);
    if (project !== null && !top.includes(project)) top[Math.min(top.length, CHIPS - 1)] = project;
    return top;
  }, [projects, project]);
  const others = projects.filter((name) => !shownProjects.includes(name));

  const search = (value: string): void => { setQuery(value); setPicked(null); setFault(null); if (list.current) list.current.scrollTop = 0; };
  const type = (value: string, composing: boolean): void => { setTyped(value); if (!composing) search(value); };
  const choose = (name: string | null): void => { setProject(name); setPicked(null); setFault(null); if (list.current) list.current.scrollTop = 0; if (wide) input.current?.focus({ preventScroll: true }); };
  useLayoutEffect(() => { chips.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [project]);
  const rowAt = (index: number): string => `${base}-${index}`;

  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const working = useRef(false);
  const open = useCallback(async (session: ShownSession): Promise<void> => {
    if (working.current) return;
    setPicked(session.id);
    setFault(null);
    if (session.pane !== null) { onClose(); onSelect(session.pane); return; }
    working.current = true;
    setBusy(session.id);
    try {
      // the PC says where: the list here may be a moment old
      const target = await fetchTarget(session);
      let pane = target.pane_id;
      if (pane === null) {
        const agent = resumeAgent(session), cwd = target.cwd;
        const made = target.workspace_id !== null
          ? await host.workspaces.createTab({ workspace_id: target.workspace_id, cwd, label: null, agent }, "local")
          : await host.workspaces.createWorkspace({ cwd, label: null, agent }, "local");
        pane = made.pane_id;
        if (!made.agent_started) {
          // never tried again on its own: the tab is there, with what the agent said
          if (alive.current) setFault({ id: session.id, text: made.error?.message ?? "没有确认恢复成功", pane });
          return;
        }
        resumed.set(session.id, { pane, at: Date.now() });
        onStarted(pane);
      }
      if (!alive.current) return;
      onClose();
      onSelect(pane);
    } catch (reason) {
      if (alive.current) setFault({ id: session.id, text: said(reason) });
    } finally {
      working.current = false;
      if (alive.current) setBusy(null);
    }
  }, [onClose, onSelect, onStarted]);

  const onKeyDown = (event: ReactKeyboardEvent): void => {
    if (isImeComposingKey(event)) return;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && rows.length > 0) {
      event.preventDefault();
      const next = (at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
      setPicked(rows[next]!.id);
      if (next === 0) list.current?.scrollTo({ top: 0 }); else document.getElementById(rowAt(next))?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && event.target === input.current) {
      event.preventDefault();
      if (current) void open(current);
    } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && typed === "" && event.target === input.current) {
      event.preventDefault();
      const ring = [null, ...projects], from = ring.indexOf(project);
      choose(ring[(from + (event.key === "ArrowRight" ? 1 : -1) + ring.length) % ring.length] ?? null);
    }
  };
  const clear = (): boolean => { if (typed === "") return false; type("", false); input.current?.focus(); return true; };
  const failure = words !== "" ? answered?.error : recent === null ? recentError : null;
  // the pointer resting where rows scroll past under it does not pick them (Row's onMouseMove needs a move)
  let index = 0;
  return <UiDialog open paused={paused} onClose={onClose} onEscape={clear} sheetGrip={false} initialFocus={input} aria-label="搜索会话" className="ssearch" scrimClassName="ssearch-scrim" onKeyDown={onKeyDown}>
    <div className="ssearch-head">
      <Search aria-hidden="true" />
      <input ref={input} type="search" role="combobox" aria-expanded="true" aria-controls={`${base}-list`} aria-activedescendant={current ? rowAt(at) : undefined} aria-label="搜索会话" placeholder="搜索会话" value={typed}
        autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go"
        onChange={(event) => type(event.target.value, (event.nativeEvent as InputEvent).isComposing === true)} onCompositionEnd={(event) => type(event.currentTarget.value, false)} />
      {loading && <i className="ssearch-spin" role="status" aria-label="搜索中" />}
      <button type="button" className="ssearch-close" aria-label={typed !== "" && wide ? "清空" : "关闭"} onClick={() => { if (!wide || !clear()) onClose(); }}><X aria-hidden="true" /></button>
    </div>
    <div ref={chips} className="ssearch-chips" role="group" aria-label="项目">
      <button type="button" className="ssearch-chip" aria-pressed={project === null} onClick={() => choose(null)}>全部</button>
      {shownProjects.map((name) => <button key={name} type="button" className="ssearch-chip" aria-pressed={project === name} onClick={() => choose(name)}>{name}</button>)}
      {others.length > 0 && <label className="ssearch-chip ssearch-more-projects">更多<ChevronDown aria-hidden="true" />
        <select aria-label="更多项目" value="" onChange={(event) => choose(event.target.value)}><option value="" disabled hidden />{others.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>}
    </div>
    <div className="ssearch-body">
      <div ref={list} className="ssearch-list" id={`${base}-list`} role="listbox" aria-label="会话">
        {groups.map((group) => <div key={group.key} role="group" aria-label={group.label}>
          <div className="ssearch-group" aria-hidden="true">{group.label}</div>
          {group.rows.map((session) => { const place = index++; return <div key={session.id} role="presentation">
            <Row id={rowAt(place)} session={session} picked={place === at} busy={busy === session.id} terms={terms} showProject={project === null} lead={wide ? 10 : 3} now={now} onPick={setPicked} onOpen={open} />
            {fault?.id === session.id && <p className="ssearch-fault" role="alert">{fault.text}{fault.pane !== undefined && <button type="button" onClick={() => { onClose(); onSelect(fault.pane!, "terminal"); }}>查看终端</button>}</p>}
          </div>; })}
        </div>)}
        {hidden > 0 && <button type="button" className="ssearch-hidden" onClick={() => setWithScheduled(true)}>另有 {hidden} 个定时任务会话</button>}
        {failure ? <div className="ssearch-empty" role="alert">{failure}<br /><button type="button" onClick={() => { setFound(null); setRetry((count) => count + 1); }}>重试</button></div>
          : rows.length === 0 && !loading && hidden === 0 && <div className="ssearch-empty">{terms.length > 0 ? "没有找到相关会话" : "没有最近关闭的会话"}
            {project !== null && terms.length > 0 && <><br /><button type="button" onClick={() => choose(null)}>在全部项目中搜索</button></>}</div>}
      </div>
      {wide && <SessionSearchPreview rows={rows} at={at} terms={terms} />}
    </div>
  </UiDialog>;
}
