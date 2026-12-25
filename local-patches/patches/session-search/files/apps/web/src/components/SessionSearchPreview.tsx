/**
 * Local patch: the picked session's own words beside the list. One page is read around the hit (or the newest page) and
 * more as it scrolls; the page before stays until the next one is here, so moving along the list never flashes.
 */
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { fetchPage, marked, nearHit, plain, type SearchPage, type ShownSession } from "../lib/sessionSearch.ts";

export function Marked({ text, terms }: { text: string; terms: readonly string[] }) {
  return <>{marked(text, terms).map((part, at) => part.hit ? <mark key={at}>{part.text}</mark> : part.text)}</>;
}

const SETTLE_MS = 60, EDGE = 600, KEPT = 40;
const kept = new Map<string, Promise<SearchPage>>();
const pageKey = (session: ShownSession, terms: readonly string[]): string => `${session.id}\0${session.at}\0${terms.join(" ")}\0${nearHit(session.text, terms)}`;
function firstPage(session: ShownSession, terms: readonly string[]): { key: string; page: Promise<SearchPage>; had: boolean } {
  const key = pageKey(session, terms), had = kept.get(key);
  if (had) { kept.delete(key); kept.set(key, had); return { key, page: had, had: true }; }
  const page = fetchPage(session, { q: terms.join(" "), near: nearHit(session.text, terms) });
  kept.set(key, page);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  page.catch(() => kept.delete(key));
  return { key, page, had: false };
}

type Line = SearchPage["messages"][number] & { n: number };
interface Shown { key: string; session: ShownSession; terms: readonly string[]; lines: Line[]; before: number | null; after: number | null; error?: string }
const Bubble = memo(function Bubble({ line, terms }: { line: Line; terms: readonly string[] }) {
  return <p className={line.role === "assistant" ? undefined : `is-${line.role}`} data-hit={line.hit}><Marked text={line.role === "note" ? line.text : plain(line.text)} terms={terms} /></p>;
});

export function SessionSearchPreview({ rows, at, terms }: { rows: readonly ShownSession[]; at: number; terms: readonly string[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const session = rows[at];
  const wanted = session ? pageKey(session, terms) : null;
  const latest = useRef({ rows, at, terms, session });
  latest.current = { rows, at, terms, session };
  useEffect(() => {
    const { session, terms, rows, at } = latest.current;
    if (wanted === null || !session) { setShown(null); return; }
    let gone = false;
    const read = (): void => {
      firstPage(session, terms).page.then((page) => {
        if (gone) return;
        setShown({ key: wanted, session, terms, lines: page.messages.map((message, n) => ({ ...message, n })), before: page.before, after: page.after });
        // the neighbours, for the next key press; Antigravity's are read whole by ccs, so only on request
        for (const step of [1, -1, 2]) { const next = rows[at + step]; if (next && next.agent !== "agy") firstPage(next, terms).page.catch(() => {}); }
      }, (reason: unknown) => { if (!gone) setShown({ key: wanted, session, terms, lines: [], before: null, after: null, error: reason instanceof Error ? reason.message : String(reason) }); });
    };
    const timer = window.setTimeout(read, kept.has(wanted) ? 0 : SETTLE_MS);
    return () => { gone = true; window.clearTimeout(timer); };
  }, [wanted]);

  const reading = useRef(false);
  const held = useRef<{ key: string; first: number; height: number } | null>(null);
  const extend = useRef(() => {});
  extend.current = () => {
    const node = box.current;
    if (!node || !shown || reading.current) return;
    const up = shown.before !== null && node.scrollTop < EDGE;
    const down = !up && shown.after !== null && node.scrollHeight - node.scrollTop - node.clientHeight < EDGE;
    if (!up && !down) return;
    reading.current = true;
    fetchPage(shown.session, up ? { before: shown.before! } : { after: shown.after! }).then((page) => setShown((now) => {
      if (now?.key !== shown.key) return now;
      if (up) { const first = (now.lines[0]?.n ?? 0) - page.messages.length; return { ...now, before: page.messages.length === 0 ? null : page.before, lines: [...page.messages.map((message, n) => ({ ...message, n: first + n })), ...now.lines] }; }
      const last = (now.lines.at(-1)?.n ?? -1) + 1;
      return { ...now, after: page.messages.length === 0 ? null : page.after, lines: [...now.lines, ...page.messages.map((message, n) => ({ ...message, n: last + n }))] };
    }), () => setShown((now) => now?.key === shown.key ? { ...now, before: null, after: null } : now)).finally(() => { reading.current = false; extend.current(); });
  };
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || !shown) return;
    const before = held.current, first = shown.lines[0]?.n ?? 0;
    if (before?.key !== shown.key) {
      const hit = node.querySelector<HTMLElement>("[data-hit]");
      // a long message is placed by its first marked word, not by its top
      const mark = hit?.querySelector<HTMLElement>("mark") ?? hit;
      node.scrollTop = mark ? node.scrollTop + mark.getBoundingClientRect().top - node.getBoundingClientRect().top - node.clientHeight / 3 : node.scrollHeight;
    } else if (first < before.first) node.scrollTop += node.scrollHeight - before.height;
    held.current = { key: shown.key, first, height: node.scrollHeight };
    extend.current();
  }, [shown]);

  return <div ref={box} className="ssearch-preview" tabIndex={-1} aria-label="会话预览" onScroll={() => extend.current()}>
    {shown?.error ? <div className="ssearch-empty">{shown.error}</div> : shown?.lines.map((line) => <Bubble key={line.n} line={line} terms={shown.terms} />)}
  </div>;
}
