import { useEffect, useMemo, useState, type RefObject } from "react";
import { ChevronDown, CornerLeftUp } from "lucide-react";

import type { MinimapRow } from "../lib/chatMinimap.ts";
import { chatQuery, queryAbove, queryRows } from "../lib/chatQuery.ts";
import { requestShownFrame } from "../lib/shownFrame.ts";

export interface ChatQueryBarProps {
  rows: readonly MinimapRow[];
  positions: ReadonlyMap<string, number>;
  scroller: RefObject<HTMLDivElement | null>;
  onJump: (row: number) => void;
}

/** What was asked, over the answer in view once the question itself has scrolled away. */
export function ChatQueryBar({ rows, positions, scroller, onJump }: ChatQueryBarProps) {
  const queries = useMemo(() => queryRows(rows), [rows]);
  const [row, setRow] = useState<number | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  useEffect(() => {
    const node = scroller.current;
    if (node === null) return;
    let cancel: (() => void) | null = null;
    const measure = (): void => {
      cancel = null;
      const view = node.getBoundingClientRect(), style = getComputedStyle(node);
      // the page's header and the message box lie over the transcript's ends
      const top = view.top + (parseFloat(style.scrollPaddingTop) || 0) + 1;
      const bottom = view.bottom - (parseFloat(style.scrollPaddingBottom) || 0);
      let first = Infinity, last = -1;
      for (const item of node.querySelectorAll<HTMLElement>("[data-chat-row]")) {
        const box = item.getBoundingClientRect();
        const index = positions.get(item.dataset.chatRow ?? "");
        if (index === undefined || box.height === 0 || box.bottom <= top || box.top >= bottom) continue;
        first = Math.min(first, index); last = Math.max(last, index);
      }
      // only the footer is in view: a sent message waiting there, or the agent at work under the last row
      if (last < 0) first = last = rows.length;
      setRow(queryAbove(queries, first, last));
    };
    const schedule = (): void => { cancel ??= requestShownFrame(measure); };
    schedule();
    node.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(node);
    const content = node.querySelector(".chat-transcript");
    if (content !== null) observer.observe(content);
    return () => {
      cancel?.();
      node.removeEventListener("scroll", schedule);
      observer.disconnect();
    };
  }, [scroller, positions, queries, rows.length]);

  const query = useMemo(() => row === null ? null : chatQuery(rows, queries, row), [rows, queries, row]);
  if (query === null) return null;
  const key = `${query.row}:${query.text}`;
  const open = openKey === key;
  return <section className="chat-query-bar" aria-label="这段回答对应的提问" data-open={open || undefined}>
    <button type="button" className="chat-query-line" aria-expanded={open} title={open ? "收起" : "展开"} aria-label={open ? "收起提问" : undefined} onClick={() => setOpenKey(open ? null : key)}>
      <ChevronDown aria-hidden="true" />
      {!open && <span className="chat-query-words" dir="auto">{query.text.replace(/\s+/g, " ")}{query.before !== null && <span className="chat-query-before">{query.before.text.replace(/\s+/g, " ")}</span>}</span>}
    </button>
    {open && <div className="chat-query-full" dir="auto" tabIndex={0}>
      {query.before !== null && <p className="chat-query-before">{query.before.text}</p>}
      <p>{query.text}</p>
    </div>}
    <button type="button" className="chat-query-jump" title="跳到这条提问" aria-label="跳到这条提问" onClick={() => onJump(query.row)}><CornerLeftUp aria-hidden="true" /></button>
  </section>;
}
